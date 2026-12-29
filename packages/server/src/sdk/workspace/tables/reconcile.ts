import { context, HTTPError } from "@budibase/backend-core"
import { FieldType, type Table, type Row } from "@budibase/types"
import sdk from "../.."

export const reconcileImport = async ({
  importedTable,
  rows,
  userId,
}: {
  importedTable: Table
  rows: Row[]
  userId?: string
}) => {
  const tableId = importedTable._id!
  const db = context.getWorkspaceDB()
  return await sdk.projects.doWithProjectAssignmentsLock(async () => {
    const currentTable = await db.get<Table>(tableId)
    // Schema saves can finish their row cleanup while this import is writing.
    // Repair only this import's rows under the schema-save lock.
    const reconciledSchema = await reconcileImportedRows({
      importedTable,
      currentTable,
      rows,
    })
    let schemaChanged = false
    for (const [name, importedColumn] of Object.entries(reconciledSchema)) {
      const currentColumn = currentTable.schema[name]
      if (
        (importedColumn.type !== FieldType.OPTIONS &&
          importedColumn.type !== FieldType.ARRAY) ||
        currentColumn?.type !== importedColumn.type
      ) {
        continue
      }
      const existingValues = currentColumn.constraints?.inclusion || []
      const addedValues = (importedColumn.constraints?.inclusion || []).filter(
        value => !existingValues.includes(value)
      )
      if (addedValues.length) {
        currentColumn.constraints = {
          ...currentColumn.constraints,
          inclusion: [...new Set([...existingValues, ...addedValues])].sort(),
        }
        schemaChanged = true
      }
    }
    if (!schemaChanged) {
      return currentTable
    }
    const { table: savedTable } = await sdk.tables.internal.save(currentTable, {
      tableId,
      userId,
    })
    return savedTable
  })
}

async function reconcileImportedRows({
  importedTable,
  currentTable,
  rows,
}: {
  importedTable: Table
  currentTable: Table
  rows: Row[]
}) {
  const renames = (currentTable.pendingColumnRenames || []).slice(
    importedTable.pendingColumnRenames?.length || 0
  )
  const importedSchema = { ...importedTable.schema }
  for (const rename of renames) {
    if (importedSchema[rename.old]) {
      importedSchema[rename.updated] ??= importedSchema[rename.old]
      delete importedSchema[rename.old]
    }
  }
  const obsoleteColumns = [
    ...new Set([
      ...Object.keys(importedTable.schema),
      ...renames.flatMap(rename => [rename.old, rename.updated]),
    ]),
  ].filter(column => !currentTable.schema[column])
  if (!obsoleteColumns.length && !renames.length) {
    return importedSchema
  }

  const db = context.getWorkspaceDB()
  let rowIds = rows.map(row => row._id!)
  for (let attempt = 0; attempt < 3 && rowIds.length; attempt++) {
    const persistedRows = await db.getMultiple<Row>(rowIds, {
      allowMissing: true,
    })
    const updates = persistedRows.filter(row => {
      let changed = false
      for (const rename of renames) {
        if (row[rename.old] !== undefined) {
          if (row[rename.updated] === undefined) {
            row[rename.updated] = row[rename.old]
          }
          delete row[rename.old]
          changed = true
        }
      }
      for (const column of obsoleteColumns) {
        if (column in row) {
          delete row[column]
          changed = true
        }
      }
      return changed
    })
    if (!updates.length) {
      return importedSchema
    }

    const results = await db.bulkDocs(updates)
    const failures = results.filter(result => result.error)
    if (failures.some(result => result.error !== "conflict")) {
      throw new HTTPError(
        "Could not reconcile imported rows with the table schema.",
        500
      )
    }
    rowIds = failures.map(result => result.id)
  }
  if (rowIds.length) {
    throw new HTTPError(
      "Imported rows changed while reconciling the table schema.",
      409
    )
  }
  return importedSchema
}
