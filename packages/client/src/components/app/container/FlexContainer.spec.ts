// @vitest-environment jsdom
import { describe, expect, it, onTestFinished, vi } from "vitest"
import { styleable } from "@/utils/styleable"
import { getCustomGapStyles } from "./FlexContainer.svelte"

vi.mock("@/stores", () => ({ builderStore: {} }))

describe("FlexContainer", () => {
  it("preserves both custom gaps and CSS without a trailing semicolon", () => {
    const target = document.createElement("div")
    const styles = getCustomGapStyles({
      styles: { custom: "color: red" },
      gap: { column: "8px", row: "2em" },
    })
    const action = styleable(target, styles)
    onTestFinished(() => action.destroy())

    const { style } = target
    expect({
      color: style.color,
      columnGap: style.getPropertyValue("--custom-column-gap"),
      rowGap: style.getPropertyValue("--custom-row-gap"),
    }).toEqual({ color: "red", columnGap: "8px", rowGap: "2em" })
  })
})
