import { afterEach, describe, expect, it, vi } from "vitest"
import type { AppNavigationLink } from "@budibase/types"
import { createNumberChangeHandler, navigationUrl } from "./clientCompatibility"

const legacy = {
  additiveColumns: false,
  submenuLinks: false,
  debounceNumberFields: false,
}

describe("saved navigation links", () => {
  const item: AppNavigationLink = {
    type: "sublinks",
    text: "Reports",
    url: "/reports",
    subLinks: [{ type: "link", text: "Sales", url: "/sales" }],
  }

  it("ignores an unused URL on a legacy submenu", () => {
    expect(navigationUrl({ item, compatibility: legacy })).toBeUndefined()
  })

  it("allows a newly configured parent link in an older workspace", () => {
    expect(
      navigationUrl({
        item: { ...item, parentLinkEnabled: true },
        compatibility: legacy,
      })
    ).toBe("/reports")
  })

  it("retains configured parent URLs from 4.6.0", () => {
    expect(
      navigationUrl({
        item,
        compatibility: { ...legacy, submenuLinks: true },
      })
    ).toBe("/reports")
  })

  it("keeps ordinary links in older workspaces", () => {
    expect(
      navigationUrl({
        item: { ...item, type: "link" },
        compatibility: legacy,
      })
    ).toBe("/reports")
  })
})

describe("saved number field actions", () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it("fires every legacy change synchronously and in order", () => {
    const handler = createNumberChangeHandler()
    const onChange = vi.fn()
    for (const value of [1, 2]) {
      handler.change({ value, onChange, compatibility: legacy })
    }
    expect(onChange.mock.calls).toEqual([[{ value: 1 }], [{ value: 2 }]])
  })

  it.each([
    {
      compatibility: { ...legacy, debounceNumberFields: true },
      debounceMs: undefined,
    },
    { compatibility: legacy, debounceMs: 500 },
  ])("debounces changes with $debounceMs ms configured", options => {
    vi.useFakeTimers()
    const handler = createNumberChangeHandler()
    const onChange = vi.fn()
    handler.change({ ...options, value: 1, onChange })
    vi.advanceTimersByTime(499)
    handler.change({ ...options, value: 2, onChange })
    vi.advanceTimersByTime(500)
    expect(onChange.mock.calls).toEqual([[{ value: 2 }]])
  })
})
