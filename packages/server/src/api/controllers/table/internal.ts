import isEqual from "lodash/isEqual"
import { generateTableID } from "../../../db/utils"
import { importInternalTableRows } from "./utils"
import {
  BulkImportRequest,
  BulkImportResponse,
  RenameColumn,
  SaveTableRequest,
  SaveTableResponse,
  Table,
  TableSourceType,
  UserCtx,
} from "@budibase/types"
import sdk from "../../../sdk"
import { withPublishLock } from "../deploy"

export async function updateTable(
  ctx: UserCtx<SaveTableRequest, SaveTableResponse>,
  renaming?: RenameColumn
) {
  const { _rename, rows, ...rest } = ctx.request.body
  const previous = await sdk.tables.getTable(rest._id!)
  if (
    rest._rev &&
    rest._rev !== previous._rev &&
    rest.projectIds !== undefined &&
    !isEqual(rest.projectIds, previous.projectIds ?? [])
  ) {
    ctx.throw(409, "Table changed while saving.")
  }
  const projectIds = await sdk.projects.resolveUpdatedProjectIds({
    projectIds: rest.projectIds,
    currentProjectIds: previous.projectIds,
  })
  let tableToSave: Table = {
    _id: generateTableID(),
    ...rest,
    _rev: previous._rev,
    projectIds,
    // Ensure these fields are populated, even if not sent in the request
    type: rest.type || "table",
    sourceType: rest.sourceType || TableSourceType.INTERNAL,
  }

  if (!tableToSave.views) {
    tableToSave.views = {}
  }

  try {
    const { table, oldTable } = await sdk.tables.internal.save(tableToSave, {
      userId: ctx.user._id,
      rowsToImport: rows,
      requireCurrentRevision: rest.projectIds !== undefined,
      tableId: ctx.request.body._id,
      renaming,
    })

    return { table, oldTable }
  } catch (err: any) {
    if (err?.status === 409) throw err
    if (err instanceof Error) {
      ctx.throw(400, err.message)
    } else {
      ctx.throw(err.status || 500, err.message || err)
    }
  }
}

export async function destroy(ctx: UserCtx) {
  const tableToDelete = await sdk.tables.getTable(ctx.params.tableId)
  try {
    const { table } = await sdk.tables.internal.destroy(tableToDelete)
    return table
  } catch (err: any) {
    if (err instanceof Error) {
      ctx.throw(400, err.message)
    } else {
      ctx.throw(err.status || 500, err.message || err)
    }
  }
}

export async function bulkImport(
  ctx: UserCtx<BulkImportRequest, BulkImportResponse>
) {
  const { rows, identifierFields } = ctx.request.body
  const importRows = async () =>
    importInternalTableRows({
      table: await sdk.tables.getTable(ctx.params.tableId),
      rows,
      identifierFields,
      userId: ctx.user._id,
    })
  return rows?.length ? await withPublishLock(importRows) : await importRows()
}
