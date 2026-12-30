import { appPackage } from "@/stores/builder/tests/fixtures/appPackage"
import { render, waitFor } from "@testing-library/svelte"
import { get } from "svelte/store"
import { beforeEach, describe, expect, it, vi } from "vitest"
import MockSlot from "@/test/mocks/MockSlot.svelte"
import { auth, projectsStore } from "@/stores/portal"
import { API } from "@/api"
import {
  deploymentStore,
  initialise,
  previewStore,
  reset,
  screenStore,
  workspaceStore,
} from "@/stores/builder"
import WorkspaceLayout from "./_layout.workspace.svelte"

const routeMocks = vi.hoisted(() => ({
  setParams: vi.fn<(value: Record<string, string>) => void>(),
}))
vi.mock("@roxi/routify", async () => {
  const { writable } = await import("svelte/store")
  const params = writable({})
  routeMocks.setParams.mockImplementation(params.set)
  return { params, goto: writable(vi.fn()) }
})

vi.mock("@budibase/shared-core", () => ({
  sdk: {
    users: {
      isAdmin: () => false,
      canCreateApps: () => false,
      isBuilder: () => false,
    },
  },
}))

vi.mock("@budibase/bbui", () => ({
  Heading: MockSlot,
  Layout: MockSlot,
  Body: MockSlot,
  notifications: { error: vi.fn() },
}))

vi.mock("@/api", () => ({ API: { fetchAppPackage: vi.fn() } }))

vi.mock("@/stores/builder", async () => {
  const { writable } = await import("svelte/store")
  const workspaceStore = writable({ appId: "", hasAppPackage: false })
  return {
    workspaceStore: {
      ...workspaceStore,
      reset: () => workspaceStore.set({ appId: "", hasAppPackage: false }),
    },
    initialise: vi.fn(),
    reset: vi.fn(() => workspaceStore.set({ appId: "", hasAppPackage: false })),
    builderStore: writable({ created: false }),
    previewStore: {
      ...writable({ showPreview: false }),
      setUpdatingAppPackage: vi.fn(),
    },
    deploymentStore: { load: vi.fn() },
    componentStore: writable({}),
    screenStore: { ...writable({ screens: [] }), syncAppScreens: vi.fn() },
  }
})

vi.mock("@/stores/portal", async () => {
  const { writable } = await import("svelte/store")
  return {
    workspacesStore: { load: vi.fn() },
    admin: writable({ maintenance: [] }),
    aiConfigsStore: { init: vi.fn() },
    auth: {
      ...writable({ user: {} }),
      updateLastVisitedWorkspace: vi.fn().mockResolvedValue(undefined),
    },
    projectsStore: { fetch: vi.fn() },
  }
})

vi.mock("@/stores/bb", async () => {
  const { writable } = await import("svelte/store")
  return { bb: writable({ settings: { open: false } }) }
})

vi.mock("./_components/SideNav/SideNav.svelte", () => ({ default: MockSlot }))
vi.mock("./_components/InviteUsersModal.svelte", () => ({ default: MockSlot }))
vi.mock("./_components/PreviewOverlay.svelte", () => ({ default: MockSlot }))
vi.mock("@/components/projects/ProjectSetupBackButton.svelte", () => ({
  default: MockSlot,
}))

describe("Workspace initialization", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    workspaceStore.reset()
    routeMocks.setParams({ screenId: "screen_first" })
    vi.mocked(API.fetchAppPackage).mockResolvedValue(appPackage())
    vi.mocked(initialise).mockImplementation(async () => {
      workspaceStore.update(state => ({ ...state, hasAppPackage: true }))
      return true
    })
  })

  it("retries failed hydration before synchronizing later screen changes", async () => {
    vi.mocked(initialise).mockImplementationOnce(async () => {
      workspaceStore.update(state => ({ ...state, hasAppPackage: true }))
      throw new Error("Hydration failed")
    })
    const view = render(WorkspaceLayout, { workspaceId: "app_first" })
    await view.findByText("Hydration failed")

    routeMocks.setParams({ screenId: "screen_second" })
    await waitFor(() => expect(initialise).toHaveBeenCalledTimes(2))
    routeMocks.setParams({ screenId: "screen_third" })
    await waitFor(() =>
      expect(screenStore.syncAppScreens).toHaveBeenCalledWith(
        appPackage(),
        "screen_third"
      )
    )

    expect(initialise).toHaveBeenLastCalledWith(appPackage(), "screen_second")
  })

  it("loads workspace metadata when a refresh takes over the initial package", async () => {
    vi.mocked(initialise).mockResolvedValueOnce(false)
    render(WorkspaceLayout, { workspaceId: "app_first" })

    await waitFor(() =>
      expect(previewStore.setUpdatingAppPackage).toHaveBeenLastCalledWith(false)
    )

    expect(deploymentStore.load).toHaveBeenCalledOnce()
    expect(projectsStore.fetch).toHaveBeenCalledExactlyOnceWith("app_first")
    expect(auth.updateLastVisitedWorkspace).toHaveBeenCalledWith("app_first")
  })

  it("retries a superseded package before using the screen-only shortcut", async () => {
    vi.mocked(initialise).mockResolvedValueOnce(false)
    render(WorkspaceLayout, { workspaceId: "app_first" })
    await waitFor(() =>
      expect(previewStore.setUpdatingAppPackage).toHaveBeenLastCalledWith(false)
    )

    routeMocks.setParams({ screenId: "screen_second" })
    await waitFor(() =>
      expect(initialise).toHaveBeenLastCalledWith(appPackage(), "screen_second")
    )

    expect(screenStore.syncAppScreens).not.toHaveBeenCalled()
    expect(auth.updateLastVisitedWorkspace).toHaveBeenCalledTimes(1)
  })

  it("initializes again after changing workspaces", async () => {
    const view = render(WorkspaceLayout, { workspaceId: "app_first" })
    await waitFor(() => expect(initialise).toHaveBeenCalledTimes(1))
    await view.rerender({ workspaceId: "app_second" })
    await waitFor(() => expect(initialise).toHaveBeenCalledTimes(2))

    expect(get(workspaceStore).appId).toBe("app_second")
    expect(reset).toHaveBeenCalledTimes(2)
    expect(screenStore.syncAppScreens).not.toHaveBeenCalled()
  })
  it("loads projects and records the visit after hydration without repeating on screen changes", async () => {
    render(WorkspaceLayout, { workspaceId: "app_first" })
    await waitFor(() =>
      expect(auth.updateLastVisitedWorkspace).toHaveBeenCalledWith("app_first")
    )

    routeMocks.setParams({ screenId: "screen_second" })
    await waitFor(() =>
      expect(screenStore.syncAppScreens).toHaveBeenCalledWith(
        appPackage(),
        "screen_second"
      )
    )

    expect(projectsStore.fetch).toHaveBeenCalledExactlyOnceWith("app_first")
    expect(auth.updateLastVisitedWorkspace).toHaveBeenCalledTimes(1)
  })
})
