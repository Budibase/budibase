import { z } from "zod"
import { events } from "@budibase/backend-core"
import { isAllowedDisplayField } from "@budibase/shared-core"
import {
  FieldType,
  INTERNAL_TABLE_SOURCE_ID,
  TableSourceType,
  type Table,
  type TableSchema,
} from "@budibase/types"
import sdk from "../../sdk"
import { resourceIdSchema, resourceNameSchema } from "../schemas"
import { McpToolError } from "../toolError"
import { findTable, nativeTables, tableSummary } from "./workspace"

export const tableInput = z.strictObject({ tableId: resourceIdSchema })

const column = z.strictObject({
  name: resourceNameSchema.refine(
    name => !name.startsWith("_") && !Object.hasOwn(Object.prototype, name),
    "Reserved column name"
  ),
  type: z.enum([FieldType.STRING, FieldType.NUMBER, FieldType.BOOLEAN]),
  required: z.boolean(),
})

export const updateTableInput = tableInput.extend({
  expectedRevision: resourceIdSchema,
  patches: z
    .array(
      column.extend({ op: z.literal("add_column"), required: z.literal(false) })
    )
    .min(1)
    .max(12),
})

export const createTableInput = z.strictObject({
  name: resourceNameSchema,
  columns: z.array(column).min(1).max(100),
  primaryDisplay: column.shape.name.optional(),
})

const addColumns = ({
  schema,
  columns,
}: {
  schema: TableSchema
  columns: z.infer<typeof column>[]
}) => {
  const names = new Set(Object.keys(schema).map(name => name.toLowerCase()))
  for (const { name, type, required } of columns) {
    const key = name.toLowerCase()
    if (names.has(key)) {
      throw new McpToolError(`Column "${name}" already exists.`)
    }
    names.add(key)
    schema[name] = { name, type, constraints: { type, presence: required } }
  }
  return schema
}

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
      schema: addColumns({ schema: {}, columns }),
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
    addColumns({ schema: table.schema, columns: patches })
    await sdk.tables.update(table)
    const saved = await sdk.tables.getTable(tableId)
    await events.table.updated(previous, saved)
    return describeTable(saved)
  })
