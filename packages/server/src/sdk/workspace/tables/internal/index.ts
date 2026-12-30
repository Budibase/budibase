import { context, HTTPError } from "@budibase/backend-core"
import { quotas } from "@budibase/pro"
import { findDuplicateInternalColumns } from "@budibase/shared-core"
import {
  FieldType,
  RenameColumn,
  Row,
  type RowValue,
  Table,
  TableSourceType,
  ViewStatisticsSchema,
  ViewV2,
  WithoutDocMetadata,
} from "@budibase/types"
import { cloneDeep } from "lodash/fp"
import isEqual from "lodash/isEqual"
import { runStaticFormulaChecks } from "../../../../api/controllers/table/bulkFormula"
import {
  checkForColumnUpdates,
  hasTypeChanged,
  internalTableCleanup,
  mergePendingColumnRenames,
  reconcileImportedRows,
  TableSaveFunctions,
} from "../../../../api/controllers/table/utils"
import { EventType, updateLinks } from "../../../../db/linkedRows"
import { generateTableID, getRowParams } from "../../../../db/utils"
import { AttachmentCleanup } from "../../../../utilities/rowProcessor"
import * as viewsSdk from "../../views"
import { getTable } from "../getters"
import { ensureValidPrimaryDisplay } from "../utils"
import { checkAutoColumns } from "./utils"

export async function create(
  table: WithoutDocMetadata<Table>,
  rows?: Row[],
  userId?: string
) {
  const tableId = generateTableID()

  let tableToSave: Table = {
    _id: tableId,
    ...table,
    // Ensure these fields are populated, even if not sent in the request
    type: table.type || "table",
    sourceType: TableSourceType.INTERNAL,
  }

  const isImport = !!rows

  if (!tableToSave.views) {
    tableToSave.views = {}
  }

  try {
    const { table } = await save(tableToSave, {
      userId,
      rowsToImport: rows,
      isImport,
    })

    return table
  } catch (err: any) {
    if (err instanceof Error) {
      throw new HTTPError(err.message, 400)
    } else {
      throw new HTTPError(err.message || err, err.status || 500)
    }
  }
}

export async function save(
  table: Table,
  opts?: {
    userId?: string
    tableId?: string
    rowsToImport?: Row[]
    renaming?: RenameColumn
    isImport?: boolean
    requireCurrentRevision?: boolean
    skipDefinitionRebuildLock?: boolean
  }
) {
  const db = context.getWorkspaceDB()

  // if the table obj had an _id then it will have been retrieved
  let oldTable: Table | undefined
  if (opts?.tableId) {
    oldTable = await getTable(opts.tableId)
    if (opts.requireCurrentRevision && table._rev !== oldTable._rev) {
      throw new HTTPError("Table changed while saving.", 409)
    }
  }

  // check all types are correct
  if (hasTypeChanged(table, oldTable)) {
    throw new Error("A column type has changed.")
  }

  // check for case sensitivity - we don't want to allow duplicated columns
  const duplicateColumn = findDuplicateInternalColumns(table)
  if (duplicateColumn.length) {
    throw new Error(
      `Column(s) "${duplicateColumn.join(
        ", "
      )}" are duplicated - check for other columns with these name (case in-sensitive)`
    )
  }

  // check that subtypes have been maintained
  table = checkAutoColumns(table, oldTable)

  // saving a table is a complex operation, involving many different steps, this
  // has been broken out into a utility to make it more obvious/easier to manipulate
  const tableSaveFunctions = new TableSaveFunctions({
    userId: opts?.userId,
    oldTable,
    importRows: opts?.rowsToImport,
  })
  table = await tableSaveFunctions.before(table)

  let renaming = opts?.renaming
  if (renaming && renaming.old === renaming.updated) {
    renaming = undefined
  }

  // rename row fields when table column is renamed
  if (renaming && table.schema[renaming.updated]?.type === FieldType.LINK) {
    throw new Error("Cannot rename a linked column.")
  }

  let pendingColumnRenames = oldTable?.pendingColumnRenames
    ? oldTable.pendingColumnRenames
    : []
  if (renaming) {
    pendingColumnRenames = mergePendingColumnRenames(
      pendingColumnRenames,
      renaming
    )
  }
  if (pendingColumnRenames.length > 0) {
    table.pendingColumnRenames = pendingColumnRenames
  } else {
    delete table.pendingColumnRenames
  }

  const columnUpdates = await checkForColumnUpdates(table, oldTable, renaming)

  ensureValidPrimaryDisplay(table)

  // update schema of non-statistics views when new columns are added
  for (let view in table.views) {
    const tableView = table.views[view]
    if (!tableView) continue

    if (viewsSdk.isV2(tableView)) {
      if (oldTable?.views && oldTable.views[view]) {
        table.views[view] = viewsSdk.syncSchema(
          oldTable.views[view] as ViewV2,
          table.schema,
          {
            renameColumn: renaming,
            primaryDisplay: table.primaryDisplay,
            previousPrimaryDisplay: oldTable?.primaryDisplay,
          }
        )
      }
      continue
    }

    if (
      (tableView.schema as ViewStatisticsSchema).group ||
      tableView.schema.field
    )
      continue
    tableView.schema = table.schema
  }

  // update linked rows
  const linkResp = await updateLinks({
    eventType: oldTable ? EventType.TABLE_UPDATED : EventType.TABLE_SAVE,
    table: table,
    oldTable: oldTable,
  })
  if (linkResp != null && linkResp._rev) {
    table._rev = linkResp._rev
  }

  // A conflicting schema write must leave row values and attachments intact.
  let result = await db.put(table)
  table._rev = result.rev

  if (oldTable && columnUpdates) {
    const { rawRows, updatedRows } = columnUpdates
    const writes = updatedRows.length ? await db.bulkDocs(updatedRows) : []
    // Repair rows inserted or edited since the snapshot.
    const revisions = new Map(writes.map(write => [write.id, write.rev]))
    const { rows } = await db.allDocs<RowValue>(
      getRowParams(table._id!, null, { include_docs: false })
    )
    const rowIds = rows
      .filter(row => revisions.get(row.id) !== row.value.rev)
      .map(row => row.id)
    await reconcileImportedRows({
      importedTable: oldTable,
      currentTable: table,
      rowIds,
    })
    await AttachmentCleanup.tableUpdate(table, rawRows, {
      oldTable,
      rename: renaming,
    })
  }
  const savedTable = cloneDeep(table)

  table = await tableSaveFunctions.after(table, {
    skipDefinitionRebuildLock: opts?.skipDefinitionRebuildLock,
  })
  // the table may be updated as part of the table save after functionality - need to write it
  if (!isEqual(savedTable, table)) {
    result = await db.put(table)
    table._rev = result.rev
  }
  // has to run after, make sure it has _id
  await runStaticFormulaChecks(table, { oldTable, deletion: false })
  return { table, oldTable }
}

export async function destroy(table: Table) {
  const db = context.getWorkspaceDB()
  const tableId = table._id!

  // Delete all rows for that table - we have to retrieve the full rows for
  // attachment cleanup, this may be worth investigating if there is a better
  // way - we could delete all rows without the `include_docs` which would be faster
  const rows = (
    await db.allDocs<Row>(
      getRowParams(tableId, null, {
        include_docs: true,
      })
    )
  ).rows.map(data => data.doc!)
  await db.bulkDocs(rows.map((row: Row) => ({ ...row, _deleted: true })))

  // remove rows from quota
  await quotas.removeRows(rows.length, {
    tableId,
  })

  // update linked rows
  await updateLinks({
    eventType: EventType.TABLE_DELETE,
    table: table,
  })

  // don't remove the table itself until very end
  await db.remove(tableId, table._rev)

  // final cleanup, attachments, indexes, SQS
  await internalTableCleanup(table, rows)

  return { table }
}
