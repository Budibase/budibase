import { render, screen } from "@testing-library/svelte"
import { describe, expect, it } from "vitest"
import MockSettingsPage from "@/test/mocks/MockSettingsPage.svelte"
import Router from "./Router.svelte"

describe("Settings router", () => {
  it("updates page props and routing context without remounting for a parameter change", async () => {
    const entry = {
      path: "/connections/:id",
      component: MockSettingsPage,
      props: { label: "Connection" },
    }
    const { rerender } = render(Router, {
      props: { route: { entry, params: { id: "first" } } },
    })
    const page = screen.getByText("Connection: first / first")

    await rerender({ route: { entry, params: { id: "second" } } })

    expect(screen.getByText("Connection: second / second")).toBe(page)
  })
})
