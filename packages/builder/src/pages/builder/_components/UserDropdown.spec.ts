import { fireEvent, render, screen } from "@testing-library/svelte"
import { getContext } from "svelte"
import { readable } from "svelte/store"
import { describe, expect, it, vi } from "vitest"
import MockActionMenu from "@/test/mocks/MockActionMenu.svelte"
import MockMenuItem from "@/test/mocks/MockMenuItem.svelte"
import UserDropdown from "./UserDropdown.svelte"

const goto = vi.hoisted(() => vi.fn())

vi.mock("@roxi/routify", () => ({
  // Like Routify, require component context on first subscription.
  goto: readable(goto, () => {
    getContext("routifyupdatepage")
  }),
}))

vi.mock("@budibase/bbui", async importOriginal => ({
  ...(await importOriginal<typeof import("@budibase/bbui")>()),
  ActionMenu: MockActionMenu,
  MenuItem: MockMenuItem,
}))

vi.mock("@/api", () => ({ API: {} }))
vi.mock("@/stores/portal", () => ({
  admin: readable({ cloud: false }),
  auth: readable({ user: { email: "user@example.com" } }),
}))

describe("UserDropdown", () => {
  it("navigates to the app portal when closing developer mode", async () => {
    const { container } = render(UserDropdown)
    container.classList.add("modal-container")
    await fireEvent.click(screen.getByText("Close developer mode"))
    expect(goto).toHaveBeenCalledWith("/apps")
  })
})
