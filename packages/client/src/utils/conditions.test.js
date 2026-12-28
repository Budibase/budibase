// @vitest-environment jsdom
import { describe, expect, it } from "vitest"
import {
  enrichGridConditions,
  getEnabledConditions,
  getActiveConditions,
  reduceConditionActions,
} from "./conditions"

describe("reduceConditionActions", () => {
  const columns = activeFields =>
    ["firstName", "lastName", "email"].map(field => ({
      field,
      label: field,
      active: activeFields.includes(field),
    }))

  it("combines column updates from multiple conditions", () => {
    const { settingUpdates } = reduceConditionActions({
      conditions: [
        {
          action: "update",
          setting: "columns",
          settingValue: columns(["lastName"]),
        },
        {
          action: "update",
          setting: "columns",
          settingValue: columns(["email"]),
        },
      ],
    })

    expect(settingUpdates.columns).toEqual(columns(["lastName", "email"]))
  })

  it("keeps the last matching column rule for legacy tables", () => {
    const { settingUpdates } = reduceConditionActions({
      compatibility: { additiveColumns: false },
      conditions: [
        {
          action: "update",
          setting: "columns",
          settingValue: columns(["email"]),
        },
        {
          action: "update",
          setting: "columns",
          settingValue: columns(["lastName"]),
        },
      ],
    })
    expect(settingUpdates.columns).toEqual(columns(["lastName"]))
  })

  it("combines newly configured columns in a legacy workspace", () => {
    const { settingUpdates } = reduceConditionActions({
      compatibility: { additiveColumns: false },
      conditions: ["email", "lastName"].map(field => ({
        action: "update",
        setting: "columns",
        additiveColumns: true,
        settingValue: columns([field]),
      })),
    })
    expect(settingUpdates.columns).toEqual(columns(["lastName", "email"]))
  })

  it("lets later conditions override non-column settings", () => {
    const { settingUpdates } = reduceConditionActions({
      conditions: [
        { action: "update", setting: "title", settingValue: "A" },
        { action: "update", setting: "title", settingValue: "B" },
      ],
    })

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
