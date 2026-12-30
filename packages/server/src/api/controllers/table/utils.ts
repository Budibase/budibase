import {
  context,
  db as dbCore,
  events,
  HTTPError,
} from "@budibase/backend-core"
import { quotas } from "@budibase/pro"
import {
  AutoFieldSubType,
  Database,
  Datasource,
  DocumentType,
  FieldSchema,
  FieldType,
  NumberFieldMetadata,
  RelationshipFieldMetadata,
  RenameColumn,
  Row,
  SEPARATOR,
  SourceName,
  Table,
  View,
} from "@budibase/types"
import { cloneDeep } from "lodash/fp"
import isEqual from "lodash/isEqual"
import {
  CanSwitchTypes,
  GOOGLE_SHEETS_PRIMARY_KEY,
  SwitchableTypes,
  USERS_TABLE_SCHEMA,
} from "../../../constants"
import { generateRowID, getRowParams, InternalTables } from "../../../db/utils"
import env from "../../../environment"
import sdk from "../../../sdk"
import {
  AttachmentCleanup,
  inputProcessing,
} from "../../../utilities/rowProcessor"
import { isRows, isSchema, parse } from "../../../utilities/schema"
import { getViews, saveView } from "../view/utils"
import viewTemplate from "../view/viewBuilder"
import { runStaticFormulaChecks } from "./bulkFormula"

export async function clearColumns(table: Table, columnNames: string[]) {
  const db = context.getWorkspaceDB()
  const rows = await db.allDocs(
    getRowParams(table._id, null, {
      include_docs: true,
    })
  )
  return (await db.bulkDocs(
    rows.rows.map(({ doc }: any) => {
      columnNames.forEach((colName: any) => delete doc[colName])
      return doc
    })
  )) as { id: string; _rev?: string }[]
}

export async function checkForColumnUpdates(
  updatedTable: Table,
  oldTable?: Table,
  columnRename?: RenameColumn
) {
  const db = context.getWorkspaceDB()
  let updatedRows: Row[] | undefined
  let deletedColumns: any = []
  if (oldTable && oldTable.schema && updatedTable.schema) {
    deletedColumns = Object.keys(oldTable.schema).filter(
      colName => updatedTable.schema[colName] == null
    )
  }
  // check for renaming of columns or deleted columns
  if (columnRename || deletedColumns.length !== 0) {
    // Update all rows
    const rows = await db.allDocs(
      getRowParams(updatedTable._id, null, {
        include_docs: true,
      })
    )
    const rawRows = rows.rows.map(({ doc }: any) => doc)
    updatedRows = rawRows.map((row: any) => {
      row = cloneDeep(row)
      if (columnRename) {
        const hasUpdated = row[columnRename.updated] !== undefined
        const hasOld = row[columnRename.old] !== undefined
        if (!hasUpdated && hasOld) {
          row[columnRename.updated] = row[columnRename.old]
        }
        delete row[columnRename.old]
      } else if (deletedColumns.length !== 0) {
        deletedColumns.forEach((colName: any) => delete row[colName])
      }
      return row
    })

    // cleanup any attachments from object storage for deleted attachment columns
    await AttachmentCleanup.tableUpdate(updatedTable, rawRows, {
      oldTable,
      rename: columnRename,
    })
    // Update views
    await checkForViewUpdates(updatedTable, deletedColumns, columnRename)
  }

  return { rows: updatedRows, table: updatedTable }
}

// makes sure the passed in table isn't going to reset the auto ID
export function makeSureTableUpToDate(table: Table, tableToSave: Table) {
  if (!table) {
    return tableToSave
  }
  // Refresh membership together with the revision if an assignment raced this save.
  if (tableToSave._rev !== table._rev) {
    tableToSave.projectIds = table.projectIds
  }
  // sure sure rev is up to date
  tableToSave._rev = table._rev
  // make sure auto IDs are always updated - these are internal
  // so the client may not know they have changed
  let field: any
  let column: any
  for ([field, column] of Object.entries(table.schema)) {
    if (
      column.autocolumn &&
      column.subtype === AutoFieldSubType.AUTO_ID &&
      tableToSave.schema[field]
    ) {
      const tableCol = tableToSave.schema[field] as NumberFieldMetadata
      tableCol.lastID = column.lastID
    }
  }
  return tableToSave
}

export async function importToRows(
  data: Row[],
  table: Table,
  userId?: string,
  opts?: { keepCouchId: boolean }
) {
  const originalTable = table
  const finalData: Row[] = []
  const keepCouchId = !!opts?.keepCouchId
  for (let i = 0; i < data.length; i++) {
    let row = data[i]
    if (keepCouchId && row._id) {
      const rowPrefix = `${DocumentType.ROW}${SEPARATOR}${table._id}${SEPARATOR}`
      if (typeof row._id !== "string" || !row._id.startsWith(rowPrefix)) {
        throw new HTTPError("Invalid row ID", 400)
      }
    }
    row._id = (keepCouchId && row._id) || generateRowID(table._id!)
    row.type = "row"
    row.tableId = table._id

    // We use a reference to table here and update it after input processing,
    // so that we can auto increment auto IDs in imported data properly
    row = await inputProcessing(userId, table, row, {
      noAutoRelationships: true,
    })

    // However here we must reference the original table, as we want to mutate
    // the real schema of the table passed in, not the clone used for
    // incrementing auto IDs
    for (const [fieldName, schema] of Object.entries(originalTable.schema)) {
      if (schema.type === FieldType.LINK && data.find(row => row[fieldName])) {
        throw new HTTPError(
          `Can't bulk import relationship fields for internal databases, found value in field "${fieldName}"`,
          400
        )
      }

      if (
        (schema.type === FieldType.OPTIONS ||
          schema.type === FieldType.ARRAY) &&
        row[fieldName]
      ) {
        const isArray = Array.isArray(row[fieldName])

        // Add option to inclusion constraints
        const rowVal = isArray ? row[fieldName] : [row[fieldName]]
        let merged = [...schema.constraints!.inclusion!, ...rowVal]
        let superSet = new Set(merged)
        schema.constraints!.inclusion = Array.from(superSet)
        schema.constraints!.inclusion.sort()

        // If array type, ensure we import the value as an array
        if (!isArray && schema.type === FieldType.ARRAY) {
          row[fieldName] = rowVal
        }
      }
    }

    finalData.push(row)
  }
  return finalData
}

export async function handleDataImport(
  table: Table,
  opts?: {
    identifierFields?: string[]
    userId?: string
    importRows?: Row[]
    onRowsImported?: (rows: Row[]) => void
  }
) {
  const schema = table.schema
  const identifierFields = opts?.identifierFields || []
  const importRows = opts?.importRows

  if (!importRows || !isRows(importRows) || !isSchema(schema)) {
    return table
  }

  const db = context.getWorkspaceDB()
  const data = parse(importRows, table)

  const finalData = await importToRows(data, table, opts?.userId, {
    keepCouchId: identifierFields.includes("_id"),
  })

  let newRowCount = finalData.length

  //Set IDs of finalData to match existing row if an update is expected
  if (identifierFields.length > 0) {
    const allDocs = await db.allDocs(
      getRowParams(table._id, null, {
        include_docs: true,
      })
    )
    allDocs.rows
      .map(existingRow => existingRow.doc)
      .forEach((doc: any) => {
        finalData.forEach((finalItem: any) => {
          let match = true
          for (const field of identifierFields) {
            if (finalItem[field] !== doc[field]) {
              match = false
              break
            }
          }
          if (match) {
            finalItem._id = doc._id
            finalItem._rev = doc._rev

            newRowCount--
          }
        })
      })
  }

  await quotas.addRows(newRowCount, () => db.bulkDocs(finalData), {
    tableId: table._id,
  })

  opts?.onRowsImported?.(finalData)
  await events.rows.imported(table, finalData.length)
  return table
}

export async function importInternalTableRows({
  table,
  rows,
  identifierFields,
  userId,
}: {
  table: Table
  rows: Row[]
  identifierFields?: string[]
  userId?: string
}) {
  const db = context.getWorkspaceDB()
  const tableId = table._id!
  const originalSchema = cloneDeep(table.schema)
  let importedRows: Row[] = []
  const importedTable = await handleDataImport(table, {
    importRows: rows,
    identifierFields,
    userId,
    onRowsImported: rows => {
      importedRows = rows
    },
  })
  const importedSchema = cloneDeep(importedTable.schema)
  // Keep only import-added options before reconciling any column renames.
  for (const [name, column] of Object.entries(importedSchema)) {
    if (column.type !== FieldType.OPTIONS && column.type !== FieldType.ARRAY) {
      continue
    }
    const originalValues = originalSchema[name].constraints?.inclusion || []
    column.constraints = {
      ...column.constraints,
      inclusion: (column.constraints?.inclusion || []).filter(
        value => !originalValues.includes(value)
      ),
    }
  }

  for (let attempt = 0; ; attempt++) {
    const currentTable = await db.get<Table>(tableId)
    // Schema saves can finish their row cleanup while this import is writing.
    const reconciledSchema = await reconcileImportedRows({
      importedTable: { ...importedTable, schema: importedSchema },
      currentTable,
      rowIds: importedRows.map(row => row._id!),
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
    try {
      const { table: savedTable } = await sdk.tables.internal.save(
        currentTable,
        {
          tableId,
          userId,
          requireCurrentRevision: true,
        }
      )
      return savedTable
    } catch (error) {
      if (attempt >= 2 || !dbCore.isDocumentConflictError(error)) throw error
    }
  }
}

export async function reconcileImportedRows({
  importedTable,
  currentTable,
  rowIds,
}: {
  importedTable: Table
  currentTable: Table
  rowIds: string[]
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

export async function handleSearchIndexes(table: Table) {
  const db = context.getWorkspaceDB()
  // create relevant search indexes
  if (table.indexes && table.indexes.length > 0) {
    const currentIndexes = await db.getIndexes()
    const indexName = `search:${table._id}`

    const existingIndex = currentIndexes.indexes.find(
      (existing: any) => existing.name === indexName
    )

    if (existingIndex) {
      const currentFields = existingIndex.def.fields.map(
        (field: any) => Object.keys(field)[0]
      )

      // if index fields have changed, delete the original index
      if (!isEqual(currentFields, table.indexes)) {
        await db.deleteIndex(existingIndex)
        // create/recreate the index with fields
        await db.createIndex({
          index: {
            fields: table.indexes,
            name: indexName,
            ddoc: "search_ddoc",
            type: "json",
          },
        })
      }
    } else {
      // create/recreate the index with fields
      await db.createIndex({
        index: {
          fields: table.indexes,
          name: indexName,
          ddoc: "search_ddoc",
          type: "json",
        },
      })
    }
  }
  return table
}

export function checkStaticTables(table: Table) {
  // check user schema has all required elements
  if (table._id === InternalTables.USER_METADATA) {
    for (let [key, schema] of Object.entries(USERS_TABLE_SCHEMA.schema)) {
      // check if the schema exists on the table to be created/updated
      if (table.schema[key] == null) {
        table.schema[key] = schema as FieldSchema
      }
    }
  }
  return table
}

class TableSaveFunctions {
  db: Database
  userId?: string
  oldTable?: Table
  importRows?: Row[]
  rows?: Row[]

  constructor({
    userId,
    oldTable,
    importRows,
  }: {
    userId?: string
    oldTable?: Table
    importRows?: Row[]
  }) {
    this.db = context.getWorkspaceDB()
    this.userId = userId
    this.oldTable = oldTable
    this.importRows = importRows
  }

  // before anything is done
  async before(table: Table) {
    if (this.oldTable) {
      table = makeSureTableUpToDate(this.oldTable, table)
    }
    table = checkStaticTables(table)
    return table
  }

  // when confirmed valid
  async mid(table: Table, columnRename?: RenameColumn) {
    let response = await checkForColumnUpdates(
      table,
      this.oldTable,
      columnRename
    )
    this.rows = response.rows
    return table
  }

  // after saving
  async after(table: Table, opts?: { skipDefinitionRebuildLock?: boolean }) {
    table = await handleSearchIndexes(table)
    table = await handleDataImport(table, {
      importRows: this.importRows,
      userId: this.userId,
    })

    await sdk.tables.sqs.addTable(table, {
      skipDefinitionRebuildLock: opts?.skipDefinitionRebuildLock,
    })
    return table
  }

  getUpdatedRows() {
    return this.rows
  }
}

export async function checkForViewUpdates(
  table: Table,
  deletedColumns: string[],
  columnRename?: RenameColumn
) {
  const views = await getViews()
  const tableViews = views.filter(view => view.meta?.tableId === table._id)

  // Check each table view to see if impacted by this table action
  for (let view of tableViews) {
    let needsUpdated = false
    const viewMetadata = view.meta as any
    if (!viewMetadata) {
      continue
    }

    // First check for renames, otherwise check for deletions
    if (columnRename) {
      // Update calculation field if required
      if (viewMetadata.field === columnRename.old) {
        viewMetadata.field = columnRename.updated
        needsUpdated = true
      }

      // Update group by field if required
      if (viewMetadata.groupBy === columnRename.old) {
        viewMetadata.groupBy = columnRename.updated
        needsUpdated = true
      }

      // Update filters if required
      if (viewMetadata.filters) {
        viewMetadata.filters.forEach((filter: any) => {
          if (filter.key === columnRename.old) {
            filter.key = columnRename.updated
            needsUpdated = true
          }
        })
      }
    } else if (deletedColumns) {
      deletedColumns.forEach((column: string) => {
        // Remove calculation statement if required
        if (viewMetadata.field === column) {
          delete viewMetadata.field
          delete viewMetadata.calculation
          delete viewMetadata.groupBy
          needsUpdated = true
        }

        // Remove group by field if required
        if (viewMetadata.groupBy === column) {
          delete viewMetadata.groupBy
          needsUpdated = true
        }

        // Remove filters referencing deleted field if required
        if (viewMetadata.filters && viewMetadata.filters.length) {
          const initialLength = viewMetadata.filters.length
          viewMetadata.filters = viewMetadata.filters.filter((filter: any) => {
            return filter.key !== column
          })
          if (initialLength !== viewMetadata.filters.length) {
            needsUpdated = true
          }
        }
      })
    }

    // Update view if required
    if (needsUpdated) {
      const groupByField: any = Object.values(table.schema).find(
        (field: any) => field.name == view.groupBy
      )
      const newViewTemplate = viewTemplate(
        viewMetadata,
        groupByField?.type === FieldType.ARRAY
      )
      const viewName = view.name!
      await saveView(null, viewName, newViewTemplate)
      if (!newViewTemplate.meta?.schema) {
        newViewTemplate.meta!.schema = table.schema
      }
      if (table.views?.[viewName]) {
        table.views[viewName] = newViewTemplate.meta as View
      }
    }
  }
}

export function mergePendingColumnRenames(
  existing: RenameColumn[],
  renaming: RenameColumn
) {
  const pending = existing ? [...existing] : []
  pending.push(renaming)
  return pending
}

export function generateForeignKey(
  column: RelationshipFieldMetadata,
  relatedTable: Table
) {
  return `fk_${relatedTable.name}_${column.fieldName}`
}

export function generateJunctionTableName(
  column: RelationshipFieldMetadata,
  table: Table,
  relatedTable: Table
) {
  return `jt_${table.name}_${relatedTable.name}_${column.name}_${column.fieldName}`
}

export function foreignKeyStructure(keyName: string, meta?: any) {
  const structure: any = {
    type: FieldType.NUMBER,
    constraints: {},
    name: keyName,
  }
  if (meta) {
    structure.meta = meta
  }
  return structure
}

export function areSwitchableTypes(type1: FieldType, type2: FieldType) {
  if (
    SwitchableTypes.indexOf(type1) === -1 &&
    SwitchableTypes.indexOf(type2) === -1
  ) {
    return false
  }
  for (let option of CanSwitchTypes) {
    const index1 = option.indexOf(type1),
      index2 = option.indexOf(type2)
    if (index1 !== -1 && index2 !== -1 && index1 !== index2) {
      return true
    }
  }
  return false
}

export function hasTypeChanged(table: Table, oldTable: Table | undefined) {
  if (!oldTable) {
    return false
  }
  for (let [key, field] of Object.entries(oldTable.schema)) {
    if (!table.schema[key]) {
      continue
    }
    const oldType = field.type
    const newType = table.schema[key].type
    if (oldType !== newType && !areSwitchableTypes(oldType, newType)) {
      return true
    }
  }
  return false
}

// used for external tables, some of them will have static schemas that need
// to be hard set
export function setStaticSchemas(datasource: Datasource, table: Table) {
  // GSheets is a specific case - only ever has a static primary key
  if (table && datasource.source === SourceName.GOOGLE_SHEETS) {
    table.primary = [GOOGLE_SHEETS_PRIMARY_KEY]
    // if there is an id column, remove it, should never exist in GSheets
    delete table.schema?.id
  }
  return table
}

export async function internalTableCleanup(table: Table, rows?: Row[]) {
  const db = context.getWorkspaceDB()
  const tableId = table._id!
  // remove table search index
  if (!env.isTest() || env.COUCH_DB_URL) {
    const currentIndexes = await db.getIndexes()
    const existingIndex = currentIndexes.indexes.find(
      (existing: any) => existing.name === `search:${tableId}`
    )
    if (existingIndex) {
      await db.deleteIndex(existingIndex)
    }
  }

  // has to run after, make sure it has _id
  await runStaticFormulaChecks(table, {
    deletion: true,
  })
  if (rows) {
    await AttachmentCleanup.tableDelete(table, rows)
  }

  await sdk.tables.sqs.removeTable(table)
}

const _TableSaveFunctions = TableSaveFunctions
export { _TableSaveFunctions as TableSaveFunctions }
