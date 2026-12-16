import { FieldType } from "@budibase/types"
import TestConfiguration from "../../tests/utilities/TestConfiguration"
import { createTable, getTable, updateTable } from "../tools/tables"

describe("MCP tables", () => {
  const config = new TestConfiguration()
  beforeAll(async () => {
    await config.init()
  })
  afterAll(() => config.end())

  const columns = [
    { name: "Title", type: FieldType.STRING, required: true } as const,
  ]

  it("rejects a duplicate table name regardless of case", async () => {
    await config.doInContext(undefined, async () => {
      await createTable({ name: "Tasks", columns })
      await expect(createTable({ name: "tasks", columns })).rejects.toThrow(
        "already exists"
      )
    })
  })

  it("preserves a concurrent edit when a stale table revision is supplied", async () => {
    await config.doInContext(undefined, async () => {
      const table = await createTable({ name: "Items", columns })
      const tableId = table.tableId!
      const patch = {
        op: "add_column",
        name: "Notes",
        type: FieldType.STRING,
        required: false,
      } as const
      const input = { tableId, expectedRevision: table.tableRevision! }
      const saved = await updateTable({ ...input, patches: [patch] })
      await expect(
        updateTable({ ...input, patches: [{ ...patch, name: "Other" }] })
      ).rejects.toThrow("table changed")
      expect(await getTable({ tableId })).toEqual(saved)
    })
  })
})
