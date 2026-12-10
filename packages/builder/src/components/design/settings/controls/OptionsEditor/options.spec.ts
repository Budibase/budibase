import { describe, expect, it } from "vitest"
import { ensureOptionIds } from "./options"

describe("ensureOptionIds", () => {
  it("adds unique ids to options without ids", () => {
    const result = ensureOptionIds([
      { label: "A", value: "a" },
      { label: "B", value: "b" },
    ])

    expect(result.map(({ label, value }) => ({ label, value }))).toEqual([
      { label: "A", value: "a" },
      { label: "B", value: "b" },
    ])
    expect(result.every(option => option.id)).toBe(true)
    expect(new Set(result.map(option => option.id)).size).toBe(2)
  })

  it("keeps existing unique ids", () => {
    const options = [
      { id: "one", label: "A", value: "a" },
      { id: "two", label: "B", value: "b" },
    ]

    expect(ensureOptionIds(options)).toEqual(options)
  })

  it("replaces duplicate ids", () => {
    const result = ensureOptionIds([
      { id: "same", label: "A", value: "a" },
      { id: "same", label: "B", value: "b" },
    ])

    expect(result[0].id).toBe("same")
    expect(result[1].id).not.toBe("same")
  })

  it.each([undefined, null])(
    "returns an empty list when options are %s",
    options => {
      expect(ensureOptionIds(options)).toEqual([])
    }
  )
})
