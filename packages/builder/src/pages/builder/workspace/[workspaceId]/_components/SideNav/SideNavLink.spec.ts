import { fireEvent, render, screen } from "@testing-library/svelte"
import { readable } from "svelte/store"
import { describe, expect, it, vi } from "vitest"
import SideNavLink from "./SideNavLink.svelte"

vi.mock("@roxi/routify", () => ({
  isActive: readable((url: string) => url === "/home"),
}))

describe("SideNavLink", () => {
  it("updates highlighting when the destination or menu state changes", async () => {
    const { rerender } = render(SideNavLink, {
      props: { text: "Home", url: "/home" },
    })
    const link = screen.getByRole("link", { name: "Home" })
    expect(link).toHaveClass("active")
    await rerender({ text: "Home", url: "/home", forceActive: false })
    expect(link).not.toHaveClass("active")
    await rerender({
      text: "Activity",
      url: "/activity",
      forceActive: undefined,
    })
    expect(link).not.toHaveClass("active")
    expect(link).toHaveAttribute("href", "/activity")
    await rerender({ text: "Activity", url: "/activity", forceActive: true })
    expect(link).toHaveClass("active")
  })

  it("forwards clicks on sidebar actions without a destination", async () => {
    const onclick = vi.fn()
    render(SideNavLink, { props: { text: "Invite users", onclick } })
    await fireEvent.click(screen.getByText("Invite users"))
    expect(onclick).toHaveBeenCalledOnce()
  })
})
