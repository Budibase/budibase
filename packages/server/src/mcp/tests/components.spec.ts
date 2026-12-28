import { createComponentValidator } from "../componentValidation"
import { getComponentCatalog, newComponent } from "../tools/components"

describe("MCP component validation", () => {
  const library = "@budibase/standard-components"
  const validator = createComponentValidator()
  const dataSource = { type: "table", tableId: "one", resourceId: "one" }
  it.each([
    ["repeater", { dataProvider: 123 }, 'Invalid setting "dataProvider"'],
    [
      "bar",
      { dataProvider: "provider", labelColumn: {}, valueColumns: ["Amount"] },
      'Invalid setting "labelColumn"',
    ],
    ["dataprovider", { dataSource, filter: true }, 'Invalid setting "filter"'],
    ["tableblock", {}, 'Missing required setting "dataSource"'],
    [
      "chartblock",
      { dataSource, chartType: "bar", labelColumn: "Name" },
      'Missing required setting "valueColumns"',
    ],
    ["missing", {}, "Unknown standard component"],
    ["textv2", { typo: "Hello" }, 'Invalid setting "typo"'],
    ["link", { openInNewTab: "yes" }, 'Invalid setting "openInNewTab"'],
    ["formblock", { actionType: "Other" }, 'Invalid setting "actionType"'],
    ["formblock", { fields: ["Name"] }, "name, active"],
    [
      "formblock",
      { fields: [{ name: "Name", active: "yes" }] },
      "name, active",
    ],
    [
      "formblock",
      { dataSource: { type: "table", tableId: "one" } },
      "matching tableId",
    ],
    [
      "gridblock",
      { table: { type: "table", tableId: "one", resourceId: "two" } },
      "matching tableId",
    ],
    [
      "formblock",
      {
        dataSource: {
          type: "table",
          tableId: "datasource_plus_other__orders",
          resourceId: "datasource_plus_other__orders",
        },
      },
      "Native table not found",
    ],
    ["dataprovider", {}, 'Missing required setting "dataSource"'],
    ["image", {}, 'Missing required setting "url"'],
  ] as const)(
    "rejects an invalid %s definition %j",
    async (type, settings, message) => {
      const component = newComponent({
        type: `${library}/${type}`,
        name: "Component",
        settings: {},
      })
      Object.assign(component, settings)
      await expect(
        validator.validateSettings({ component, settings, creating: true })
      ).rejects.toThrow(message)
    }
  )

  it("accepts bindings in a boolean setting", async () => {
    const settings = { disabled: "{{ State.Disabled }}" }
    const component = newComponent({
      type: `${library}/button`,
      name: "Button",
      settings,
    })
    await expect(
      validator.validateSettings({ component, settings })
    ).resolves.toBeUndefined()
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
