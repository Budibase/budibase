// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"
import { PopoverAlignment } from "../constants"
import positionDropdown from "./positionDropdown"

interface PanelOptions {
  viewport: number
  anchorLeft: number
  minWidth?: number
  maxWidth?: number
  wrap?: boolean
  resizable?: boolean
}

const positionPanel = ({
  viewport,
  anchorLeft,
  minWidth,
  maxWidth,
  wrap = false,
  resizable = true,
}: PanelOptions) => {
  vi.stubGlobal("innerWidth", viewport)
  vi.stubGlobal("innerHeight", 768)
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
    top: 680,
    bottom: 712,
    height: 32,
  })
  panel.getBoundingClientRect = () => ({ ...bounds, width: 800, height: 300 })

  const action = positionDropdown(panel, {
    anchor,
    align: PopoverAlignment.Left,
    minWidth,
    maxWidth,
    widthMode: "no-anchor",
    offset: 4,
    resizable,
    wrap,
  })
  action.destroy()
  return panel.style
}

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
    { viewport: 1280, anchorLeft: 720, left: 8, width: 800 },
    { viewport: 1280, anchorLeft: 719, left: 472, width: 800 },
  ])(
    "positions a wide popover at $left px in a $viewport px viewport",
    ({ viewport, anchorLeft, left, width }) => {
      const style = positionPanel({
        viewport,
        anchorLeft,
        minWidth: 800,
        maxWidth: 800,
      })

      expect(style.left).toBe(`${left}px`)
      expect(style.minWidth).toBe(`${width}px`)
      expect(style.maxWidth).toBe(`${width}px`)
    }
  )

  it("limits a popover with no explicit width to the available space", () => {
    const style = positionPanel({ viewport: 768, anchorLeft: 484 })

    expect(style.left).toBe("8px")
    expect(style.maxWidth).toBe("752px")
    expect(style.minWidth).toBe("")
  })

  it("keeps the original alignment when neither side fits a wrapped popover", () => {
    const style = positionPanel({ viewport: 1608, anchorLeft: 790, wrap: true })

    expect(style.left).toBe("790px")
  })

  it("leaves non-resizable popovers unconstrained", () => {
    const style = positionPanel({
      viewport: 768,
      anchorLeft: 484,
      resizable: false,
    })

    expect(style.maxWidth).toBe("")
    expect(style.left).toBe("-228px")
  })
})
