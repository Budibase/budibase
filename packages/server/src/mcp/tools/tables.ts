import { z } from "zod"
import { events } from "@budibase/backend-core"
import { isAllowedDisplayField } from "@budibase/shared-core"
import {
  FieldType,
  INTERNAL_TABLE_SOURCE_ID,
  TableSourceType,
  type Table,
} from "@budibase/types"
import sdk from "../../sdk"
import { resourceIdSchema, resourceNameSchema } from "../schemas"
import { McpToolError } from "../toolError"
import { findTable, nativeTables, tableSummary } from "./workspace"

export const tableInput = z.strictObject({ tableId: resourceIdSchema })

const columnName = z
  .string()
  .trim()
  .min(1)
  .refine(
    name => !name.startsWith("_") && !Object.hasOwn(Object.prototype, name),
    "Reserved column name"
  )
const columnType = z.enum([
  FieldType.STRING,
  FieldType.NUMBER,
  FieldType.BOOLEAN,
])
export const updateTableInput = tableInput.extend({
  expectedRevision: resourceIdSchema,
  patches: z
    .array(
      z.strictObject({
        op: z.literal("add_column"),
        name: columnName,
        type: columnType,
        required: z.literal(false),
      })
    )
    .min(1)
    .max(12),
})

export const createTableInput = z.strictObject({
  name: resourceNameSchema,
  columns: z
    .array(
      z.strictObject({
        name: columnName,
        type: columnType,
        required: z.boolean(),
      })
    )
    .min(1)
    .max(100),
  primaryDisplay: columnName.optional(),
})

const describeTable = (table: Table) => ({
  ...tableSummary(table),
  schema: table.schema,
})

export const getTable = async (input: z.infer<typeof tableInput>) =>
  describeTable(
    findTable({ tableId: input.tableId, tables: await nativeTables() })
  )

export const createTable = async ({
  name,
  columns,
  primaryDisplay,
}: z.infer<typeof createTableInput>) =>
  sdk.projects.doWithProjectAssignmentsLock(async () => {
    if (
      (await sdk.tables.getAllInternalTables()).some(
        table => table.name.toLowerCase() === name.toLowerCase()
      )
    ) {
      throw new McpToolError(`Table "${name}" already exists.`)
    }
    if (
      new Set(columns.map(column => column.name.toLowerCase())).size !==
      columns.length
    ) {
      throw new McpToolError("Column names must be distinct.")
    }
    const displayColumns = columns.filter(column =>
      isAllowedDisplayField(column.name, column.type)
    )
    if (
      primaryDisplay &&
      !displayColumns.some(column => column.name === primaryDisplay)
    ) {
      throw new McpToolError(
        "The primary display column must be an eligible column in the table schema."
      )
    }
    const table = await sdk.tables.create({
      name,
      type: "table",
      sourceId: INTERNAL_TABLE_SOURCE_ID,
      sourceType: TableSourceType.INTERNAL,
      primaryDisplay: primaryDisplay ?? displayColumns[0]?.name,
      schema: Object.fromEntries(
        columns.map(column => [
          column.name,
          {
            name: column.name,
            type: column.type,
            constraints: { type: column.type, presence: column.required },
          },
        ])
      ),
      projectIds: await sdk.projects.resolveProjectIds(undefined),
    })
    await events.table.created(table)
    return describeTable(table)
  })

export const updateTable = async ({
  tableId,
  expectedRevision,
  patches,
}: z.infer<typeof updateTableInput>) =>
  sdk.projects.doWithProjectAssignmentsLock(async () => {
    const table = findTable({ tableId, tables: await nativeTables() })
    if (table._rev !== expectedRevision) {
      throw new McpToolError(
        "The table changed. Inspect it again before editing."
      )
    }

    const previous = structuredClone(table)
    const names = new Set(
      Object.keys(table.schema).map(name => name.toLowerCase())
    )
    for (const patch of patches) {
      const key = patch.name.toLowerCase()
      if (names.has(key)) {
        throw new McpToolError(`Column "${patch.name}" already exists.`)
      }
      names.add(key)
      table.schema[patch.name] = {
        name: patch.name,
        type: patch.type,
        constraints: { type: patch.type, presence: false },
      }
    }

    await sdk.tables.update(table)
    const saved = await sdk.tables.getTable(tableId)
    await events.table.updated(previous, saved)
    return describeTable(saved)
  })
