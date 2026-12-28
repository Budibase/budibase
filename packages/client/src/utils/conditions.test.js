// @vitest-environment jsdom
import { describe, expect, it } from "vitest"
import {
  enrichGridConditions,
  getEnabledConditions,
  getActiveConditions,
  reduceConditionActions,
} from "./conditions"
import { applyVisibleColumns } from "./visibleColumns"

describe("reduceConditionActions", () => {
  const columns = activeFields =>
    ["firstName", "lastName", "email"].map(field => ({
      field,
      label: field,
      active: activeFields.includes(field),
    }))

  const matchingColumnRules = ["lastName", "email"].map(field => ({
    action: "update",
    setting: "columns",
    settingValue: columns([field]),
  }))

  it("uses only the last matching column configuration", () => {
    const { settingUpdates } = reduceConditionActions(matchingColumnRules)

    expect(settingUpdates.columns).toEqual(columns(["email"]))
  })

  it.each([
    { selection: ["lastName", "email"], cleared: [] },
    { selection: "lastName,email", cleared: "" },
  ])(
    "restores the last matching rule after clearing $selection",
    ({ selection, cleared }) => {
      const { settingUpdates } = reduceConditionActions(matchingColumnRules)
      const overrides = Object.fromEntries(
        settingUpdates.columns.map(({ field, active }) => [
          field,
          { visible: active },
        ])
      )
      const visibleFields = visibleColumns =>
        Object.entries(applyVisibleColumns({ overrides, visibleColumns }))
          .filter(([, column]) => column.visible)
          .map(([field]) => field)

      expect(visibleFields(undefined)).toEqual(["email"])
      expect(visibleFields(selection)).toEqual(["lastName", "email"])
      expect(visibleFields("lastName")).toEqual(["lastName"])
      expect(visibleFields(cleared)).toEqual(["email"])
    }
  )

  it("lets later conditions override non-column settings", () => {
    const { settingUpdates } = reduceConditionActions([
      { action: "update", setting: "title", settingValue: "A" },
      { action: "update", setting: "title", settingValue: "B" },
    ])

    expect(settingUpdates.title).toEqual("B")
  })
})

describe("enrichGridConditions", () => {
  it("enriches row and current user bindings in conditions", () => {
    const context = {
      user: { roleId: "ADMIN" },
      table1: { name: "Row 1" },
    }

    const [condition] = enrichGridConditions(
      [
        {
          referenceValue: "{{ [user].[roleId] }}",
          newValue: "{{ [table1].[name] }}",
        },
      ],
      context
    )

    expect(condition.referenceValue).toEqual("ADMIN")
    expect(condition.newValue).toEqual("Row 1")
  })
})

describe("getActiveConditions", () => {
  it("ignores disabled conditions", () => {
    const active = getActiveConditions([
      {
        disabled: true,
        valueType: "string",
        operator: "equal",
        referenceValue: "x",
        newValue: "x",
      },
    ])

    expect(active).toEqual([])
  })
})

describe("getEnabledConditions", () => {
  it("filters disabled conditions", () => {
    const conditions = [{ disabled: true }, { disabled: false }]

    expect(getEnabledConditions(conditions)).toEqual([{ disabled: false }])
  })
})
