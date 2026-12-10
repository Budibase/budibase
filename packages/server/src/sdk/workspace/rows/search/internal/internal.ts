import pick from "lodash/pick"
import { context, HTTPError } from "@budibase/backend-core"
import {
  Database,
  DocumentType,
  Row,
  Table,
  TableSchema,
} from "@budibase/types"
import sdk from "../../../.."
import {
  csv,
  Format,
  json,
  jsonWithSchema,
} from "../../../../../api/controllers/view/exporters"
import {
  getFromDesignDoc,
  getFromMemoryDoc,
  migrateToDesignView,
  migrateToInMemoryView,
} from "../../../../../api/controllers/view/utils"
import * as inMemoryViews from "../../../../../db/inMemoryView"
import {
  getRowParams,
  InternalTables,
  isProdWorkspaceID,
} from "../../../../../db/utils"
import env from "../../../../../environment"
import { breakRowIdField } from "../../../../../integrations/utils"
import { outputProcessing } from "../../../../../utilities/rowProcessor"
import { ExportRowsParams, ExportRowsResult } from "../types"

export async function exportRows(
  options: ExportRowsParams
): Promise<ExportRowsResult> {
  const {
    tableId,
    format,
    rowIds,
    columns,
    query,
    sort,
    sortOrder,
    delimiter,
    customHeaders,
  } = options
  const db = context.getWorkspaceDB()
  const table = await sdk.tables.getTable(tableId)

  let result: Row[] = []
  if (rowIds) {
    const response = await db.allDocs<Row>({
      include_docs: true,
      keys: rowIds.map((row: string) => {
        const ids = breakRowIdField(row)
        if (ids.length > 1) {
          throw new HTTPError(
            "Export data does not support composite keys.",
            400
          )
        }
        return ids[0]
      }),
    })
    const matchingRows = response.rows
      .map(row => row.doc)
      .filter((row): row is Row => row?.tableId === tableId)

    result = await outputProcessing(table, matchingRows)
  } else {
    let searchResponse = await sdk.rows.search({
      tableId,
      query: query || {},
      sort,
      sortOrder,
    })
    result = searchResponse.rows
  }

  let rows: Row[] = []
  let schema = table.schema
  let headers

  result = trimFields(result, schema)

  // Filter data to only specified columns if required
  if (columns && columns.length) {
    for (let i = 0; i < result.length; i++) {
      rows[i] = {}
      for (let column of columns) {
        rows[i][column] = result[i][column]
      }
    }
    schema = pick(schema, columns)
    headers = columns
  } else {
    rows = result
  }

  let exportRows = sdk.rows.utils.cleanExportRows(
    rows,
    schema,
    format,
    columns,
    customHeaders
  )
  if (format === Format.CSV) {
    return {
      fileName: "export.csv",
      content: csv(
        headers ?? Object.keys(rows[0] ?? {}),
        exportRows,
        delimiter,
        customHeaders
      ),
    }
  } else if (format === Format.JSON) {
    return {
      fileName: "export.json",
      content: json(exportRows),
    }
  } else if (format === Format.JSON_WITH_SCHEMA) {
    return {
      fileName: "export.json",
      content: jsonWithSchema(schema, exportRows),
    }
  } else {
    throw "Format not recognised"
  }
}

export async function fetch(tableId: string): Promise<Row[]> {
  const table = await getTableForFetch(tableId)
  const rows = await fetchRaw(tableId)
  return await outputProcessing(table, rows)
}

async function getTableForFetch(tableId: string): Promise<Table> {
  try {
    return await sdk.tables.getTable(tableId)
  } catch (err) {
    const error = err as { status: number }
    const status = error.status
    if (status !== 404) {
      throw err
    }

    const devTable = await getDevTableWhenProdMissing(tableId)
    if (!devTable) {
      throw err
    }
    return devTable
  }
}

async function getDevTableWhenProdMissing(
  tableId: string
): Promise<Table | undefined> {
  const workspaceId = context.getWorkspaceId()
  if (!workspaceId || !isProdWorkspaceID(workspaceId)) {
    return
  }

  const devWorkspaceId = context.getDevWorkspaceId()
  return await context.doInWorkspaceContext(devWorkspaceId, async () => {
    if (!(await sdk.tables.doesTableExist(tableId))) {
      return
    }
    return await sdk.tables.getTable(tableId)
  })
}

export async function fetchRaw(
  tableId: string,
  limit?: number
): Promise<Row[]> {
  const db = context.getWorkspaceDB()
  let rows
  if (tableId === InternalTables.USER_METADATA) {
    rows = await sdk.users.fetchMetadata()
  } else {
    const response = await db.allDocs(
      getRowParams(tableId, null, {
        include_docs: true,
        limit,
      })
    )
    rows = response.rows.map(row => row.doc)
  }
  return rows as Row[]
}

export async function fetchLegacyView(
  viewName: string,
  options: { calculation: string; group: string; field: string }
): Promise<Row[]> {
  // if this is a table view being looked for just transfer to that
  if (viewName.startsWith(DocumentType.TABLE)) {
    return fetch(viewName)
  }

  const db = context.getWorkspaceDB()
  const { calculation, group, field } = options
  const viewInfo = await getView(db, viewName)
  let response
  if (env.SELF_HOSTED) {
    response = await db.query(`database/${viewName}`, {
      include_docs: !calculation,
      group: !!group,
    })
  } else {
    const tableId = viewInfo.meta!.tableId
    const data = await fetchRaw(tableId!)
    response = await inMemoryViews.runView(
      viewInfo,
      calculation as string,
      !!group,
      data
    )
  }

  let rows: Row[] = []
  if (!calculation) {
    response.rows = response.rows.map(row => row.doc)
    let table: Table
    try {
      table = await sdk.tables.getTable(viewInfo.meta!.tableId)
    } catch (err) {
      throw new Error("Unable to retrieve view table.")
    }
    rows = await outputProcessing(table, response.rows)
  }

  if (calculation === CALCULATION_TYPES.STATS) {
    response.rows = response.rows.map(row => ({
      group: row.key,
      field,
      ...row.value,
      avg: row.value.sum / row.value.count,
    }))
    rows = response.rows
  }

  if (
    calculation === CALCULATION_TYPES.COUNT ||
    calculation === CALCULATION_TYPES.SUM
  ) {
    rows = response.rows.map(row => ({
      group: row.key,
      field,
      value: row.value,
    }))
  }
  return rows
}

const CALCULATION_TYPES = {
  SUM: "sum",
  COUNT: "count",
  STATS: "stats",
}

async function getView(db: Database, viewName: string) {
  let mainGetter = env.SELF_HOSTED ? getFromDesignDoc : getFromMemoryDoc
  let secondaryGetter = env.SELF_HOSTED ? getFromMemoryDoc : getFromDesignDoc
  let migration = env.SELF_HOSTED ? migrateToDesignView : migrateToInMemoryView
  let viewInfo,
    migrate = false
  try {
    viewInfo = await mainGetter(db, viewName)
  } catch (err: any) {
    // check if it can be retrieved from design doc (needs migrated)
    if (err.status !== 404) {
      viewInfo = null
    } else {
      viewInfo = await secondaryGetter(db, viewName)
      migrate = !!viewInfo
    }
  }
  if (migrate) {
    await migration(db, viewName)
  }
  if (!viewInfo) {
    throw "View does not exist."
  }
  return viewInfo
}

function trimFields(rows: Row[], schema: TableSchema) {
  const allowedFields = ["_id", ...Object.keys(schema)]
  const result = rows.map(row =>
    Object.keys(row)
      .filter(key => allowedFields.includes(key))
      .reduce((acc, key) => ({ ...acc, [key]: row[key] }), {} as Row)
  )
  return result
}
