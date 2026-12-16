import { z } from "zod"
import {
  FieldType,
  INTERNAL_TABLE_SOURCE_ID,
  TableSourceType,
  type Table,
} from "@budibase/types"
import sdk from "../../sdk"
import { McpToolError } from "../toolError"
import { checkColumnBindings } from "./components"
import { assetName, findTable, id, tableSummary } from "./workspace"

export const tableInput = z.strictObject({ tableId: id })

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
  expectedRevision: id,
  patches: z
    .array(
      z.discriminatedUnion("op", [
        z.strictObject({
          op: z.literal("add_column"),
          name: columnName,
          type: columnType,
          required: z.literal(false),
        }),
        z.strictObject({ op: z.literal("remove_column"), name: columnName }),
      ])
    )
    .min(1)
    .max(12),
})

export const createTableInput = z.strictObject({
  name: assetName,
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
  describeTable(await findTable(input.tableId))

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
    if (
      primaryDisplay &&
      !columns.some(column => column.name === primaryDisplay)
    ) {
      throw new McpToolError(
        "The primary display column must be in the table schema."
      )
    }
    const table = await sdk.tables.create({
      name,
      type: "table",
      sourceId: INTERNAL_TABLE_SOURCE_ID,
      sourceType: TableSourceType.INTERNAL,
      primaryDisplay: primaryDisplay ?? columns[0].name,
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
    return describeTable(table)
  })

export const updateTable = async ({
  tableId,
  expectedRevision,
  patches,
}: z.infer<typeof updateTableInput>) =>
  sdk.projects.doWithProjectAssignmentsLock(async () => {
    const table = await findTable(tableId)
    if (table._rev !== expectedRevision) {
      throw new McpToolError(
        "The table changed. Inspect it again before editing."
      )
    }

    const names = new Set<string>()
    const removedColumns: string[] = []
    for (const patch of patches) {
      const key = patch.name.toLowerCase()
      if (names.has(key)) {
        throw new McpToolError(
          `Column "${patch.name}" has more than one patch.`
        )
      }
      names.add(key)
      if (patch.op === "add_column") {
        if (
          Object.keys(table.schema).some(name => name.toLowerCase() === key)
        ) {
          throw new McpToolError(`Column "${patch.name}" already exists.`)
        }
        table.schema[patch.name] = {
          name: patch.name,
          type: patch.type,
          constraints: { type: patch.type, presence: false },
        }
        continue
      }

      const existing = table.schema[patch.name]
      if (
        !Object.hasOwn(table.schema, patch.name) ||
        !columnType.safeParse(existing.type).success ||
        existing.autocolumn ||
        existing.constraints?.presence ||
        table.primaryDisplay === patch.name ||
        table.primary?.includes(patch.name)
      ) {
        throw new McpToolError(
          `Column "${patch.name}" is not a removable optional text, number, or boolean column.`
        )
      }
      removedColumns.push(patch.name)
      delete table.schema[patch.name]
    }

    if (removedColumns.length) {
      await checkColumnBindings({ tableId, names: removedColumns })
    }

    await sdk.tables.update(table)
    return describeTable(await sdk.tables.getTable(tableId))
  })
