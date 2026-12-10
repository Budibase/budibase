import { describe, expect, it } from "vitest"
import { applyVisibleColumns, parseVisibleColumns } from "./visibleColumns"

describe("parseVisibleColumns", () => {
  it.each([
    ["an array", ["LastName", "Email"]],
    ["a comma separated string", "LastName,Email"],
    ["a string with spaces", " LastName , Email "],
  ])("parses %s", (_, value) => {
    expect(parseVisibleColumns(value)).toEqual(["LastName", "Email"])
  })

  it.each([null, undefined, "", [], " , "])(
    "returns no fields for %j",
    value => {
      expect(parseVisibleColumns(value)).toEqual([])
    }
  )
})

describe("applyVisibleColumns", () => {
  const schema = { FirstName: {}, LastName: {}, Email: {} }

  it("leaves overrides untouched when no columns are listed", () => {
    const overrides = { FirstName: { visible: true } }

    expect(applyVisibleColumns({ overrides, visibleColumns: "", schema })).toBe(
      overrides
    )
  })

  it("shows only the listed columns and hides the rest", () => {
    const result = applyVisibleColumns({
      overrides: {},
      visibleColumns: "Email,LastName",
      schema,
    })

    expect(result).toEqual({
      FirstName: { visible: false },
      LastName: { visible: true },
      Email: { visible: true },
    })
  })

  it("overrides the column toggles and keeps other column settings", () => {
    const result = applyVisibleColumns({
      overrides: {
        FirstName: { visible: true, displayName: "First" },
        Email: { visible: false, order: 2 },
      },
      visibleColumns: ["Email"],
      schema,
    })

    expect(result).toEqual({
      FirstName: { visible: false, displayName: "First" },
      LastName: { visible: false },
      Email: { visible: true, order: 2 },
    })
  })
})
