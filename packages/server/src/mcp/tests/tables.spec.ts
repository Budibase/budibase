import { events, withEnv } from "@budibase/backend-core"
import { FieldType } from "@budibase/types"
import sdk from "../../sdk"
import TestConfiguration from "../../tests/utilities/TestConfiguration"
import { createTable, getTable, updateTable } from "../tools/tables"
import { createMcpClient } from "./client"

describe("MCP tables", () => {
  const config = new TestConfiguration()
  beforeAll(async () => {
    await config.init()
  })
  afterAll(() => config.end())

  const columns = [
    { name: "Title", type: FieldType.STRING, required: true } as const,
  ]

  const flag = {
    name: "Active",
    type: FieldType.BOOLEAN,
    required: false,
  } as const

  it("rejects a boolean primary display", async () => {
    await config.doInContext(undefined, async () => {
      await expect(
        createTable({
          name: "Invalid",
          columns: [flag],
          primaryDisplay: flag.name,
        })
      ).rejects.toThrow("primary display")
    })
  })

  it.each([
    { name: "Mixed display", fields: [flag, ...columns], expected: "Title" },
    { name: "Flags", fields: [flag], expected: undefined },
  ])(
    "selects the first eligible display field for $name",
    async ({ name, fields, expected }) => {
      await config.doInContext(undefined, async () => {
        const table = await createTable({ name, columns: fields })
        expect((await sdk.tables.getTable(table.tableId!)).primaryDisplay).toBe(
          expected
        )
      })
    }
  )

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
      jest.clearAllMocks()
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
      const original = expect.objectContaining({
        _id: tableId,
        _rev: table.tableRevision,
        schema: table.schema,
      })
      expect(events.table.created).toHaveBeenCalledWith(original)
      expect(events.table.updated).toHaveBeenCalledTimes(1)
      expect(events.table.updated).toHaveBeenCalledWith(
        original,
        expect.objectContaining({
          _id: tableId,
          _rev: saved.tableRevision,
          schema: saved.schema,
        })
      )
    })
  })

  it("rejects a mixed patch containing column removal without changing the table or its rows", async () => {
    const { callTool, toolRequest } = await createMcpClient(config)
    await withEnv(
      {
        SELF_HOSTED: false,
        DISABLE_ACCOUNT_PORTAL: "1",
        TENANT_FEATURE_FLAGS: `${config.getTenantId()}:MCP=${config.getDevWorkspaceId()}`,
      },
      async () => {
        const table = await callTool({
          name: "create_table",
          args: {
            name: "Mixed",
            columns: [
              { name: "Title", type: "string", required: true },
              { name: "Notes", type: "string", required: false },
            ],
          },
        })
        const { tableId, tableRevision } = table
        const row = await config.api.row.save(tableId, {
          Title: "Test",
          Notes: "Keep me",
        })
        const { body } = await toolRequest({
          name: "update_table",
          args: {
            tableId,
            expectedRevision: tableRevision,
            patches: [
              {
                op: "add_column",
                name: "Extra",
                type: "string",
                required: false,
              },
              { op: "remove_column", name: "Notes" },
            ],
          },
        }).expect(200)

        expect(body.result.isError).toBe(true)
        expect(
          await callTool({ name: "get_table", args: { tableId } })
        ).toEqual(table)
        expect(await config.api.row.get(tableId, row._id!)).toMatchObject({
          Notes: "Keep me",
        })
      }
    )
  })
})
