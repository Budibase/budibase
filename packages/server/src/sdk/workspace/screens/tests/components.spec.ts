import { basicTable } from "../../../../tests/utilities/structures"
import { createComponentValidator, newComponent } from ".."

describe("screen component validation", () => {
  const library = "@budibase/standard-components"
  const validator = createComponentValidator({
    getTable: async () => basicTable(),
  })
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
    [
      "formblock",
      { fields: [{ field: "name", active: true, onChange: [] }] },
      "name, active",
    ],
    [
      "formblock",
      { fields: [{ field: "name", active: true, _component: "other" }] },
      "name, active",
    ],
    [
      "formblock",
      { fields: [{ field: "name", name: "description", active: true }] },
      "name, active",
    ],
    [
      "chartblock",
      {
        dataSource,
        chartType: "bar",
        labelColumn: "missing",
        valueColumns: ["name"],
      },
      'Column "missing"',
    ],
    [
      "chartblock",
      {
        dataSource,
        chartType: "bar",
        labelColumn: "name",
        valueColumns: ["missing"],
      },
      'Column "missing"',
    ],
    ["formblock", { fields: ["Name"] }, "name, active"],
    ["formblock", { fields: [{ active: true }] }, "name, active"],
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
    ["dataprovider", {}, 'Missing required setting "dataSource"'],
    ["image", {}, 'Missing required setting "url"'],
  ] as const)(
    "rejects an invalid %s definition %j",
    async (type, settings, message) => {
      const component = newComponent({
        type: `${library}/${type}`,
        name: "Component",
        settings,
      })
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

  it("rejects clearing a required setting on edit", async () => {
    const settings = { url: "" }
    const component = newComponent({
      type: library + "/image",
      name: "Image",
      settings,
    })
    await expect(
      validator.validateSettings({ component, settings })
    ).rejects.toThrow('Missing required setting "url"')
  })

  it("requires newly active settings when the chart type changes", async () => {
    const settings = { chartType: "bar" }
    const component = newComponent({
      type: library + "/chartblock",
      name: "Chart",
      settings: {
        ...settings,
        dataSource,
        labelColumn: "name",
        valueColumn: "amount",
      },
    })
    await expect(
      validator.validateSettings({ component, settings })
    ).rejects.toThrow('Missing required setting "valueColumns"')
  })

  it("allows unrelated edits to incomplete Builder components", async () => {
    const settings = { title: "Orders" }
    const component = newComponent({
      type: library + "/tableblock",
      name: "Table",
      settings,
    })
    await expect(
      validator.validateSettings({ component, settings })
    ).resolves.toBeUndefined()
  })

  it.each([
    ["formblock", "fields", { field: "name", active: true }],
    ["tableblock", "sidePanelFields", { field: "description", active: false }],
    ["formblock", "fields", { name: "name", active: true }],
  ] as const)("accepts %s edits to %s with %j", async (type, key, field) => {
    const settings = { [key]: [field] }
    const component = newComponent({
      type: `${library}/${type}`,
      name: "Orders",
      settings: { dataSource, ...settings },
    })
    await expect(
      validator.validateSettings({ component, settings })
    ).resolves.toBeUndefined()
  })

  describe("editing a customised field", () => {
    const previousComponent = newComponent({
      type: library + "/formblock",
      name: "Form",
      settings: {
        dataSource,
        fields: [{ field: "name", active: true, label: "Original" }],
      },
    })
    it("does not copy settings from a different table", async () => {
      const settings = {
        dataSource: { type: "table", tableId: "two", resourceId: "two" },
        fields: [{ field: "name", active: true }],
      }
      const component = { ...previousComponent, ...settings }
      await validator.validateSettings({
        component,
        previousComponent,
        settings,
      })
      expect(component.fields).toEqual(settings.fields)
    })

    it("rejects extra properties on incoming fields", async () => {
      const settings = {
        fields: [{ field: "name", active: false, label: "Override" }],
      }
      await expect(
        validator.validateSettings({
          component: { ...previousComponent, ...settings },
          previousComponent,
          settings,
        })
      ).rejects.toThrow("field, active")
    })
  })

  it.each(["missing", { field: "missing", name: "name", active: true }])(
    "checks existing field %j against a replacement table",
    async field => {
      const settings = { dataSource }
      const component = newComponent({
        type: library + "/formblock",
        name: "Form",
        settings: { ...settings, fields: [field] },
      })
      await expect(
        validator.validateSettings({ component, settings })
      ).rejects.toThrow('Column "missing"')
    }
  )
})
