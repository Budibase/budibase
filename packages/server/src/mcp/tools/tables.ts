import { z } from "zod"
import { isAllowedDisplayField, isTableId } from "@budibase/shared-core"
import {
  FieldType,
  INTERNAL_TABLE_SOURCE_ID,
  InternalTable,
  TableSourceType,
  type Table,
  type TableSchema,
} from "@budibase/types"
import sdk from "../../sdk"
import { McpToolError } from "../toolError"
import { resourceIdSchema, resourceNameSchema } from "../schemas"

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

export const tableSummary = (table: Table) => ({
  tableId: table._id,
  tableRevision: table._rev,
  name: table.name,
})

const isNativeTableId = (id: string) =>
  isTableId(id) && id !== InternalTable.USER_METADATA

export const isNativeTable = (table: Table) =>
  !!table._id &&
  isNativeTableId(table._id) &&
  table.sourceType === TableSourceType.INTERNAL &&
  table.sourceId === INTERNAL_TABLE_SOURCE_ID

const describeTable = (table: Table) => ({
  ...tableSummary(table),
  schema: table.schema,
})

const getNativeTable = async (tableId: string) => {
  if (isNativeTableId(tableId)) {
    const [table] = await sdk.tables.getTables([tableId])
    if (table && isNativeTable(table)) {
      return table
    }
  }
  throw new McpToolError("Native table not found in the configured workspace.")
}

export const getTable = async ({ tableId }: z.infer<typeof tableInput>) =>
  describeTable(await getNativeTable(tableId))

const addFields = ({
  schema = {},
  columns,
}: {
  schema?: TableSchema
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

const newTable = async ({
  name,
  columns,
  primaryDisplay,
}: z.infer<typeof createTableInput>): Promise<Table> => {
  const tables = await sdk.tables.getAllInternalTables()
  if (tables.some(table => table.name.toLowerCase() === name.toLowerCase())) {
    throw new McpToolError(`Table "${name}" already exists.`)
  }
  const eligible = columns.filter(column =>
    isAllowedDisplayField(column.name, column.type)
  )
  if (
    primaryDisplay &&
    !eligible.some(column => column.name === primaryDisplay)
  ) {
    throw new McpToolError(
      "The primary display column must be an eligible column in the table schema."
    )
  }
  return {
    name,
    type: "table",
    sourceId: INTERNAL_TABLE_SOURCE_ID,
    sourceType: TableSourceType.INTERNAL,
    primaryDisplay: primaryDisplay ?? eligible[0]?.name,
    schema: addFields({ columns }),
  }
}

const addColumns = async ({
  tableId,
  expectedRevision,
  patches,
}: z.infer<typeof updateTableInput>) => {
  const table = await getNativeTable(tableId)
  if (table._rev !== expectedRevision) {
    throw new McpToolError(
      "The table changed. Inspect it again before editing."
    )
  }
  addFields({ schema: table.schema, columns: patches })
  return table
}

export const saveTable = async ({
  userId,
  input,
}: {
  userId: string
  input: z.infer<typeof createTableInput> | z.infer<typeof updateTableInput>
}) => {
  const change = await sdk.projects.doWithProjectAssignmentsLock(async () => {
    const table =
      "tableId" in input ? await addColumns(input) : await newTable(input)
    const previousTable = await sdk.tables.prepareTableSave(table)
    const savedTable = table._id
      ? (await sdk.tables.internal.save(table, { tableId: table._id, userId }))
          .table
      : await sdk.tables.create(table, undefined, userId)
    await sdk.tables.propagateTableProjects({ previousTable, savedTable })
    return { isCreate: !previousTable, previousTable, savedTable }
  })
  await sdk.tables.emitTableSaveEvent(change)
  return describeTable(change.savedTable)
}
