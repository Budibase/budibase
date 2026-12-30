import type { Table } from "@budibase/types"
import sdk from "../"
import TestConfig from "../../tests/utilities/TestConfiguration"
import { basicTable } from "../../tests/utilities/structures"

describe("tables", () => {
  const config = new TestConfig()
  let table: Table

  beforeAll(async () => {
    await config.init()
    table = await config.api.table.save(basicTable())
  })

  it.each([
    { reuse: true, reads: 0 },
    { reuse: false, reads: 1 },
  ])(
    "allows an unchanged invalid display field with $reads lookup(s)",
    async ({ reuse, reads }) => {
      const previous = { ...table, primaryDisplay: "missing" }
      const getTable = jest
        .spyOn(sdk.tables, "getTable")
        .mockResolvedValue(previous)
      try {
        await config.doInContext(config.devWorkspaceId, async () => {
          await sdk.tables.prepareTableSave({
            table: { ...previous, name: "Renamed" },
            previousTable: reuse ? previous : undefined,
          })
        })
        expect(getTable).toHaveBeenCalledTimes(reads)
      } finally {
        getTable.mockRestore()
      }
    }
  )

  describe("getTables", () => {
    it("should be able to retrieve tables", async () => {
      await config.doInContext(config.devWorkspaceId, async () => {
        const tables = await sdk.tables.getTables([table._id!])
        expect(tables.length).toBe(1)
        expect(tables[0]._id).toBe(table._id)
        expect(tables[0].name).toBe(table.name)
      })
    })

    it("shouldn't fail when retrieving tables that don't exist", async () => {
      await config.doInContext(config.devWorkspaceId, async () => {
        const tables = await sdk.tables.getTables(["ta_unknown"])
        expect(tables.length).toBe(0)
      })
    })

    it("should de-duplicate the IDs", async () => {
      await config.doInContext(config.devWorkspaceId, async () => {
        const tables = await sdk.tables.getTables([table._id!, table._id!])
        expect(tables.length).toBe(1)
      })
    })
  })
})
