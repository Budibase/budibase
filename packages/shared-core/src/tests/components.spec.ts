import type { Component } from "@budibase/types"
import {
  getSettingsDefinition,
  missingRequiredSettings,
  normalizeFieldConfiguration,
  walkComponents,
} from "../components"

const component = (name: string): Component => ({
  _component: "container",
  _instanceName: name,
  _styles: {},
})

describe("component rules", () => {
  it.each([
    "name",
    { name: "name", active: true },
    { field: "name", active: true },
  ])("reads %j as the same Builder field", entry => {
    expect(normalizeFieldConfiguration(entry)).toMatchObject({
      field: "name",
      active: true,
    })
  })

  it("preserves Builder settings and gives field precedence over name", () => {
    const entry = { field: "name", name: "old", active: false, label: "Custom" }
    expect(normalizeFieldConfiguration(entry)).toEqual(entry)
  })

  it("visits parents before children and preserves sibling order", () => {
    const root = component("root")
    const first = component("first")
    first._children = [component("nested")]
    root._children = [first, component("second")]
    expect(
      Array.from(walkComponents(root), node => node._instanceName)
    ).toEqual(["root", "first", "nested", "second"])
  })

  it.each([
    ["bar", "sales", true],
    ["pie", "sales", false],
    ["bar", undefined, false],
  ] as const)(
    "checks dependencies on the section and setting for %s / %s",
    (chartType, dataSource, required) => {
      const settings = getSettingsDefinition({
        component: "chartblock",
        name: "Chart",
        illegalChildren: [],
        legalDirectChildren: [],
        settings: [
          {
            key: "bar",
            type: "section",
            section: "Bar",
            dependsOn: { setting: "chartType", value: "bar" },
            settings: [
              {
                key: "valueColumns",
                type: "multifield",
                required: true,
                dependsOn: "dataSource",
              },
            ],
          },
        ],
      })
      const missing = missingRequiredSettings({
        component: { ...component("chart"), chartType, dataSource },
        settings,
      })
      expect(missing.some(setting => setting.key === "valueColumns")).toBe(
        required
      )
    }
  )
})
