// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"
import { PopoverAlignment } from "../constants"
import positionDropdown from "./positionDropdown"

describe("left-aligned popover positioning", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it.each([
    { viewport: 1024, anchorLeft: 484, left: 216, width: 800 },
    { viewport: 1056, anchorLeft: 484.5, left: 248, width: 800 },
    { viewport: 1057, anchorLeft: 484.5, left: 249, width: 800 },
    { viewport: 1116, anchorLeft: 484, left: 308, width: 800 },
    { viewport: 1366, anchorLeft: 683, left: 558, width: 800 },
    { viewport: 768, anchorLeft: 484, left: 8, width: 752 },
    { viewport: 1920, anchorLeft: 683, left: 683, width: 800 },
    { viewport: 1280, anchorLeft: 1000, left: 288, width: 800 },
  ])(
    "positions a wide popover at $left px in a $viewport px viewport",
    ({ viewport, anchorLeft, left, width }) => {
      vi.stubGlobal("innerWidth", viewport)
      vi.stubGlobal(
        "ResizeObserver",
        class {
          constructor(callback: () => void) {
            callback()
          }
          observe = vi.fn()
          disconnect = vi.fn()
        }
      )
      const anchor = document.createElement("button")
      const panel = document.createElement("div")
      const bounds = anchor.getBoundingClientRect()
      anchor.getBoundingClientRect = () => ({
        ...bounds,
        left: anchorLeft,
        right: anchorLeft + 88,
        width: 88,
      })
      panel.getBoundingClientRect = () => ({ ...bounds, width: 800 })

      const action = positionDropdown(panel, {
        anchor,
        align: PopoverAlignment.Left,
        minWidth: 800,
        maxWidth: 800,
        widthMode: "no-anchor",
        offset: 4,
        resizable: true,
        wrap: false,
      })
      action.destroy()

      expect(panel.style.left).toBe(`${left}px`)
      expect(panel.style.minWidth).toBe(`${width}px`)
      expect(panel.style.maxWidth).toBe(`${width}px`)
    }
  )
})
