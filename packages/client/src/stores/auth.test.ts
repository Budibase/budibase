// @vitest-environment jsdom
import { get } from "svelte/store"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { appStore } from "./app"
import { authStore } from "./auth"

const api = vi.hoisted(() => ({
  fetchSelf: vi.fn(),
  fetchBuilderSelf: vi.fn(),
}))
vi.mock("@/api", () => ({ API: api }))

describe("authStore.fetchUser", () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  it("loads the embedded user's identity and role from the workspace", async () => {
    appStore.actions.setAppEmbedded(true)
    const user = {
      _id: "us_member",
      email: "member@example.com",
      roleId: "BASIC",
    }
    api.fetchSelf.mockResolvedValue(user)
    api.fetchBuilderSelf.mockRejectedValue(new Error("Forbidden"))

    await authStore.actions.fetchUser()

    expect(get(authStore)).toEqual(user)
    expect(api.fetchBuilderSelf).not.toHaveBeenCalled()
  })

  it("keeps an anonymous embed signed out", async () => {
    appStore.actions.setAppEmbedded(true)
    api.fetchSelf.mockResolvedValue(null)

    await authStore.actions.fetchUser()

    expect(get(authStore)).toBeUndefined()
    expect(api.fetchBuilderSelf).not.toHaveBeenCalled()
  })

  it("uses the global user for a standalone app without a workspace user", async () => {
    appStore.actions.setAppEmbedded(false)
    const user = { _id: "us_member", email: "member@example.com" }
    api.fetchBuilderSelf.mockResolvedValue(user)
    api.fetchSelf.mockResolvedValue(null)

    await authStore.actions.fetchUser()

    expect(get(authStore)).toEqual(user)
  })
})
