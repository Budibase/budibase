import { z } from "zod"
import { FieldType, type Table } from "@budibase/types"
import type { BuilderTables } from "../../sdk/workspace/tables/builder"
import { resourceIdSchema, resourceNameSchema } from "../schemas"
import { tableSummary } from "./workspace"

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

const describeTable = (table: Table) => ({
  ...tableSummary(table),
  schema: table.schema,
})

export const tableTools = (tables: BuilderTables) => ({
  getTable: async ({ tableId }: z.infer<typeof tableInput>) =>
    describeTable(await tables.get(tableId)),
  createTable: async (input: z.infer<typeof createTableInput>) =>
    describeTable(await tables.create(input)),
  updateTable: async ({
    tableId,
    expectedRevision,
    patches,
  }: z.infer<typeof updateTableInput>) =>
    describeTable(
      await tables.addColumns({ tableId, expectedRevision, columns: patches })
    ),
})
