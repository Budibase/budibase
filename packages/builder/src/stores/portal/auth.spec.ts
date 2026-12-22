import type { GetGlobalSelfResponse } from "@budibase/types"
import { get } from "svelte/store"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { auth } from "./auth"

const mocks = vi.hoisted(() => ({
  setInitInfo: vi.fn(async () => ({ message: "Init info updated." })),
  updateSelf: vi.fn(),
  fetchBuilderSelf: vi.fn(),
}))

vi.mock("@/api", () => ({
  API: {
    logOut: vi.fn(),
    setInitInfo: mocks.setInitInfo,
    updateSelf: mocks.updateSelf,
    fetchBuilderSelf: mocks.fetchBuilderSelf,
  },
}))

vi.mock("@/analytics", () => ({
  default: {
    activate: vi.fn().mockResolvedValue(undefined),
    identify: vi.fn(),
  },
}))

vi.mock("@/stores/preferences", () => ({
  userPreferences: {
    syncDefaultLayout: vi.fn(),
  },
}))

vi.mock("@/stores/builder", () => ({
  reset: vi.fn(),
}))

vi.mock("./admin", () => ({ admin: {} }))

describe("AuthStore last visited workspace", () => {
  beforeEach(() => {
    mocks.updateSelf.mockReset()
    mocks.fetchBuilderSelf.mockReset()
    auth.set({
      accountPortalAccess: false,
      tenantId: "default",
      tenantSet: false,
      loaded: false,
      postLogout: false,
      isSSO: false,
    })
  })

  it("does not clear auth state when the update fails", async () => {
    auth.update(state => ({ ...state, loaded: true, tenantSet: true }))
    mocks.updateSelf.mockRejectedValueOnce(new Error("Request failed"))

    await expect(
      auth.updateLastVisitedWorkspace("app_dev_workspace_1")
    ).rejects.toThrow("Request failed")

    expect(get(auth).loaded).toBe(true)
    expect(get(auth).tenantSet).toBe(true)
    expect(mocks.fetchBuilderSelf).not.toHaveBeenCalled()
  })

  it("persists rapid workspace visits in order", async () => {
    let resolveFirstUpdate: (() => void) | undefined
    mocks.updateSelf
      .mockImplementationOnce(
        () =>
          new Promise<void>(resolve => {
            resolveFirstUpdate = resolve
          })
      )
      .mockResolvedValueOnce(undefined)

    const firstUpdate = auth.updateLastVisitedWorkspace("app_dev_workspace_1")
    await vi.waitFor(() => expect(mocks.updateSelf).toHaveBeenCalledTimes(1))

    const secondUpdate = auth.updateLastVisitedWorkspace("app_dev_workspace_2")
    expect(mocks.updateSelf).toHaveBeenCalledTimes(1)

    resolveFirstUpdate?.()
    await Promise.all([firstUpdate, secondUpdate])

    expect(mocks.updateSelf.mock.calls).toEqual([
      [{ lastVisitedWorkspaceId: "app_dev_workspace_1" }],
      [{ lastVisitedWorkspaceId: "app_dev_workspace_2" }],
    ])
  })
})

const user = {
  _id: "us_test",
  tenantId: "tenant_test",
  email: "builder@example.com",
  roles: {},
  license: {},
  budibaseAccess: true,
  accountPortalAccess: true,
  csrfToken: "csrf",
} as GetGlobalSelfResponse

describe("portal auth store", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    auth.clearInitInfoState()
  })

  it("preserves template intent when user details refresh", () => {
    auth.update(state => ({
      ...state,
      initInfo: { projectTemplate: { templateKey: "project/support" } },
    }))

    auth.setUser(user)

    expect(get(auth).initInfo).toEqual({
      projectTemplate: { templateKey: "project/support" },
    })
  })

  it("clears template intent when the session is invalidated", () => {
    auth.update(state => ({
      ...state,
      initInfo: { projectTemplate: { templateKey: "project/support" } },
    }))

    auth.clearSession()

    expect(get(auth).initInfo).toEqual({})
  })

  it("leaves the pending link for sign-in when changing organisations", async () => {
    auth.update(state => ({
      ...state,
      initInfo: { projectTemplate: { templateKey: "project/support" } },
    }))

    await auth.logout({ preserveTemplateIntent: true })

    expect(get(auth).initInfo).toEqual({})
    expect(mocks.setInitInfo).not.toHaveBeenCalled()
  })

  it("clears a pending link on explicit sign-out", async () => {
    await auth.logout()

    expect(mocks.setInitInfo).toHaveBeenCalledExactlyOnceWith({})
  })

  it("conditionally clears the matching template intent", async () => {
    auth.update(state => ({
      ...state,
      initInfo: { projectTemplate: { templateKey: "project/support" } },
    }))

    await auth.clearProjectTemplateIntent({ templateKey: "project/support" })

    expect(mocks.setInitInfo).toHaveBeenCalledWith({
      clearProjectTemplate: { templateKey: "project/support" },
    })
    expect(get(auth).initInfo).toEqual({})
  })

  it("preserves a newer local intent when an earlier clear finishes", async () => {
    let resolveClear!: (_response: { message: string }) => void
    mocks.setInitInfo.mockReturnValueOnce(
      new Promise(resolve => {
        resolveClear = resolve
      })
    )
    auth.update(state => ({
      ...state,
      initInfo: { projectTemplate: { templateKey: "project/support" } },
    }))

    const clearing = auth.clearProjectTemplateIntent({
      templateKey: "project/support",
    })
    auth.update(state => ({
      ...state,
      initInfo: { projectTemplate: { templateKey: "project/finance" } },
    }))
    resolveClear({ message: "Init info updated." })
    await clearing

    expect(get(auth).initInfo).toEqual({
      projectTemplate: { templateKey: "project/finance" },
    })
  })

  it("retains the matching intent if its cookie cannot be cleared", async () => {
    mocks.setInitInfo.mockRejectedValueOnce(new Error("unavailable"))
    auth.update(state => ({
      ...state,
      initInfo: { projectTemplate: { templateKey: "project/support" } },
    }))

    await expect(
      auth.clearProjectTemplateIntent({ templateKey: "project/support" })
    ).rejects.toThrow("unavailable")

    expect(get(auth).initInfo).toEqual({
      projectTemplate: { templateKey: "project/support" },
    })
  })
})
