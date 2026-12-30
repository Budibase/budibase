import { fireEvent, render, screen, waitFor } from "@testing-library/svelte"
import { getContext } from "svelte"
import { readable } from "svelte/store"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { BUILDER_URLS, DEFAULT_PASSWORD_POLICY } from "@budibase/shared-core"
import AuthRoute from "@/test/mocks/MockAuthRoute.svelte"
import Invite from "../invite/index.svelte"
import Auth from "./index.svelte"
import Login from "./login.svelte"

const mocks = vi.hoisted(() => ({
  goto: vi.fn(),
  redirect: vi.fn(),
  login: vi.fn().mockResolvedValue({}),
  acceptInvite: vi.fn().mockResolvedValue({ tenantId: "invited" }),
  getCookie: vi.fn(),
  removeCookie: vi.fn(),
  organisation: { isSSOEnforced: false },
}))

vi.mock("@roxi/routify", () => ({
  goto: readable(mocks.goto, () => {
    getContext("routifyupdatepage")
  }),
  redirect: readable(mocks.redirect),
  params: readable({ "?code": "invite-code", "?tenantId": "invited" }),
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
    setOrg: vi.fn(),
    validateTenantId: vi.fn(),
    checkQueryString: vi.fn(),
  },
  admin: {
    ...readable({
      multiTenancy: true,
      passwordPolicy: DEFAULT_PASSWORD_POLICY,
    }),
    init: vi.fn(),
  },
  organisation: { ...readable(mocks.organisation), init: vi.fn() },
  translations: { ...readable({ loaded: false }), init: vi.fn() },
  users: {
    fetchInvite: vi.fn().mockResolvedValue({ email: "user@example.com" }),
    acceptInvite: mocks.acceptInvite,
  },
}))

describe("Builder account access", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.organisation.isSSOEnforced = false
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

  it("accepts an SSO invitation for the invited tenant without credentials", async () => {
    mocks.organisation.isSSOEnforced = true
    render(Invite)
    await waitFor(() => expect(mocks.goto).toHaveBeenCalledWith("../auth"))
    expect(mocks.acceptInvite).toHaveBeenCalledWith({
      inviteCode: "invite-code",
      tenantId: "invited",
    })
    expect(mocks.login).not.toHaveBeenCalled()
  })

  it("blocks Enter when the invitation passwords do not match", async () => {
    const { container } = render(Invite)
    await screen.findByRole("button", { name: "Create account" })
    const [, name, , password, repeat] = container.querySelectorAll("input")
    await fireEvent.input(name, { target: { value: "Alex" } })
    await fireEvent.input(password, {
      target: { value: "ExamplePassword123!" },
    })
    await fireEvent.input(repeat, { target: { value: "mismatch" } })
    await fireEvent.keyDown(window, { key: "Enter" })
    expect(mocks.acceptInvite).not.toHaveBeenCalled()
  })

  it("accepts a password invitation after correcting a mismatch", async () => {
    const { container, unmount } = render(Invite)
    mocks.login.mockImplementationOnce(async () => {
      unmount()
      return {}
    })
    const submit = await screen.findByRole("button", { name: "Create account" })
    const [, name, , password, repeat] = container.querySelectorAll("input")
    const value = "ExamplePassword123!"
    await fireEvent.input(name, { target: { value: "Alex" } })
    await fireEvent.input(password, { target: { value } })
    await fireEvent.input(repeat, { target: { value: "mismatch" } })
    await fireEvent.input(repeat, { target: { value } })
    await fireEvent.click(submit)
    await waitFor(() =>
      expect(mocks.goto).toHaveBeenCalledWith(BUILDER_URLS.WORKSPACES)
    )
    expect(mocks.acceptInvite).toHaveBeenCalledWith({
      inviteCode: "invite-code",
      tenantId: "invited",
      firstName: "Alex",
      lastName: "",
      password: value,
    })
    expect(mocks.login).toHaveBeenCalledWith("user@example.com", value)
  })
})
