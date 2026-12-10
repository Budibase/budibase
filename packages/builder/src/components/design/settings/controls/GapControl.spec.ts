import { fireEvent, render, screen } from "@testing-library/svelte"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import GapControl from "./GapControl.svelte"

const options = [
  { label: "Medium", value: "M" },
  { label: "Custom", value: "custom" },
]

describe("GapControl", () => {
  beforeEach(() => {
    document.body.classList.add("spectrum")
  })

  afterEach(() => {
    document.body.classList.remove("spectrum")
  })

  it("initializes both gaps when switching from a preset to custom", async () => {
    const onChange = vi.fn()
    render(GapControl, { props: { value: "M", options, onChange } })

    await fireEvent.click(screen.getByRole("button", { name: /^Medium/ }))
    await fireEvent.click(
      await screen.findByRole("option", { name: /^Custom/ })
    )

    expect(onChange).toHaveBeenCalledWith({ column: "0.5rem", row: "0.5rem" })
  })

  it("displays saved custom gaps in their labeled inputs", () => {
    render(GapControl, {
      props: { value: { column: "1e-1px", row: ".5rem" }, options },
    })

    expect(screen.getByRole("spinbutton", { name: "Column gap" })).toHaveValue(
      0.1
    )
    expect(screen.getByRole("spinbutton", { name: "Row gap" })).toHaveValue(0.5)
  })

  it.each([
    { name: "Column gap", expected: { column: "2px", row: ".5rem" } },
    { name: "Row gap", expected: { column: "1e-1px", row: "2rem" } },
  ])(
    "preserves units and the other gap when editing $name",
    async ({ name, expected }) => {
      const onChange = vi.fn()
      render(GapControl, {
        props: { value: { column: "1e-1px", row: ".5rem" }, options, onChange },
      })

      await fireEvent.input(screen.getByRole("spinbutton", { name }), {
        target: { value: "2" },
      })

      expect(onChange).toHaveBeenCalledWith(expected)
    }
  )

  it("changes a custom unit without changing either gap's numeric value", async () => {
    const onChange = vi.fn()
    render(GapControl, {
      props: { value: { column: "12px", row: "0.5rem" }, options, onChange },
    })

    await fireEvent.click(screen.getByRole("button", { name: "PX" }))
    await fireEvent.keyDown(await screen.findByRole("option", { name: "EM" }), {
      key: "Enter",
    })

    expect(onChange).toHaveBeenCalledWith({ column: "12em", row: "0.5rem" })
  })
})
