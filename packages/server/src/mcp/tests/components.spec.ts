import {
  createComponentValidator,
  newComponent,
} from "../../sdk/workspace/screens"
import { getNativeTable } from "../tools/tables"
import { componentSettings, getComponentCatalog } from "../tools/components"

describe("MCP components", () => {
  const library = "@budibase/standard-components"

  it.each(["_id", "_children", "constructor"])(
    "rejects reserved key %s",
    key => {
      expect(componentSettings.safeParse({ [key]: "override" }).success).toBe(
        false
      )
    }
  )

  it("strips __proto__ from parsed settings", () => {
    expect(
      componentSettings.parse({ ["__proto__"]: "override", title: "Orders" })
    ).toEqual({ title: "Orders" })
  })

  it("rejects external tables even with matching binding IDs", async () => {
    const tableId = "datasource_plus_other__orders"
    const settings = {
      dataSource: { type: "table", tableId, resourceId: tableId },
    }
    const component = newComponent({
      type: library + "/formblock",
      name: "Orders",
      settings,
    })
    await expect(
      createComponentValidator({ getTable: getNativeTable }).validateSettings({
        component,
        settings,
        creating: true,
      })
    ).rejects.toThrow("Native table not found")
  })

  it.each(["filter", "tableColumns", "onClick"])(
    "omits and rejects unsupported %s settings",
    async key => {
      const type = library + "/tableblock"
      const { components } = await getComponentCatalog({ types: [type] })
      expect(components).not.toMatchObject([
        {
          settings: expect.arrayContaining([expect.objectContaining({ key })]),
        },
      ])
      const settings = { [key]: [] }
      const component = newComponent({ type, name: "Table", settings })
      await expect(
        createComponentValidator({ getTable: getNativeTable }).validateSettings(
          { component, settings }
        )
      ).rejects.toThrow("Invalid setting")
    }
  )

  it("omits unnamed components from the catalog", async () => {
    const { components } = await getComponentCatalog({})
    expect(components).not.toContainEqual(
      expect.objectContaining({ type: `${library}/filterconfig` })
    )
  })

  it("exposes the manifest settings for a requested component", async () => {
    const type = `${library}/formblock`
    const { components } = await getComponentCatalog({ types: [type] })
    expect(components).toMatchObject([
      {
        type,
        settings: expect.arrayContaining([
          expect.objectContaining({ key: "dataSource", type: "table" }),
        ]),
      },
    ])
  })
})
