import { fireEvent, render, screen, waitFor } from "@testing-library/svelte"
import { getContext } from "svelte"
import { readable } from "svelte/store"
import { beforeEach, describe, expect, it, vi } from "vitest"
import AuthRoute from "@/test/mocks/MockAuthRoute.svelte"
import Auth from "./index.svelte"
import Login from "./login.svelte"

const mocks = vi.hoisted(() => ({
  goto: vi.fn(),
  redirect: vi.fn(),
  login: vi.fn().mockResolvedValue({}),
  getCookie: vi.fn(),
  removeCookie: vi.fn(),
}))

vi.mock("@roxi/routify", () => ({
  goto: readable(mocks.goto, () => {
    getContext("routifyupdatepage")
  }),
  redirect: readable(mocks.redirect),
}))

vi.mock("@budibase/frontend-core", () => ({
  Constants: { Cookies: { ReturnUrl: "returnUrl" } },
  CookieUtils: { getCookie: mocks.getCookie, removeCookie: mocks.removeCookie },
  pushNumSessionsInvalidated: vi.fn(),
}))

vi.mock("@budibase/bbui", async importOriginal => ({
  ...(await importOriginal<typeof import("@budibase/bbui")>()),
  notifications: { success: vi.fn(), error: vi.fn() },
}))

vi.mock("@/stores/portal", () => ({
  auth: {
    ...readable({ tenantId: "default", tenantSet: false }),
    login: mocks.login,
    validateTenantId: vi.fn(),
    checkQueryString: vi.fn(),
  },
  admin: {
    ...readable({ multiTenancy: true }),
    init: vi.fn(),
  },
  organisation: { ...readable({ isSSOEnforced: false }), init: vi.fn() },
  translations: { ...readable({ loaded: false }), init: vi.fn() },
}))

describe("Builder account access", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("renders the page inside Routify's scoped slot", () => {
    render(AuthRoute)
    expect(screen.getByText("Login page")).toBeTruthy()
  })

  it("requests an organisation when no tenant is selected", async () => {
    render(Auth)
    await waitFor(() => expect(mocks.redirect).toHaveBeenCalledWith("./org"))
  })

  it("returns to the requested Builder page after login", async () => {
    mocks.getCookie.mockReturnValueOnce("/builder/workspaces")
    let complete!: () => void
    mocks.login.mockReturnValueOnce(
      new Promise(resolve => {
        complete = () => resolve({})
      })
    )
    const { container, unmount } = render(Login)
    const submit = await screen.findByRole("button", {
      name: "Log in to Budibase",
    })
    const [username, password] = container.querySelectorAll("input")
    await fireEvent.input(username, { target: { value: "user@example.com" } })
    await fireEvent.input(password, { target: { value: "example" } })
    await fireEvent.click(submit)
    // The auth layout removes the login page as soon as the user store updates.
    unmount()
    complete()
    await waitFor(() =>
      expect(mocks.goto).toHaveBeenCalledWith("/builder/workspaces")
    )
    expect(mocks.removeCookie).toHaveBeenCalledWith("returnUrl")
  })
})
