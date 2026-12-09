import { it, expect, describe, beforeEach, vi } from "vitest"
import { get } from "svelte/store"
import {
  INITIAL_WORKSPACE_META_STATE,
  WorkspaceMetaStore,
} from "@/stores/builder/workspace"
import {
  clientFeaturesResp,
  generateAppPackage,
  generateFakeRoutes,
  getScreenFixture,
  getScreenDocId,
} from "./fixtures"
import { API } from "@/api"

vi.mock("@/api", () => {
  return {
    API: {
      fetchAppRoutes: vi.fn(),
      fetchAppPackage: vi.fn(),
    },
  }
})

vi.mock("@/stores/builder", async () => {
  const navigationStore = {
    syncAppNavigation: vi.fn(),
  }
  const workspaceAppStore = {}

  return {
    navigationStore,
    workspaceAppStore,
  }
})

describe("Workspace Meta Store", () => {
  beforeEach(async ctx => {
    vi.clearAllMocks()

    const workspaceStore = new WorkspaceMetaStore()
    ctx.test = {
      get store() {
        return get(workspaceStore)
      },
      workspaceStore,
    }
  })

  it("Create base store with defaults", ctx => {
    expect(ctx.test.store).toStrictEqual(INITIAL_WORKSPACE_META_STATE)
  })

  it("Reset the workspace metadata to default", ctx => {
    const pkg = generateAppPackage({})
    ctx.test.workspaceStore.syncWorkspacePackage(pkg)

    expect(ctx.test.store).not.toStrictEqual(INITIAL_WORKSPACE_META_STATE)

    ctx.test.workspaceStore.reset()

    expect(ctx.test.store).toStrictEqual(INITIAL_WORKSPACE_META_STATE)
  })

  it("Sync workspace metadata from a new app package", async ctx => {
    const pkg = generateAppPackage({
      version: "2.5.0",
      revertableVersion: "2.5.6",
      upgradableVersion: "2.5.7",
      plugins: 4,
    })
    const { application: app, clientLibPath, hasLock } = pkg

    const {
      version,
      instance,
      revertableVersion,
      upgradableVersion,
      usedPlugins,
      icon,
      name,
      appId,
      url,
      features,
      pwa,
      embedSSO,
      componentLibraries,
    } = app

    ctx.test.workspaceStore.syncWorkspacePackage(pkg)

    expect(ctx.test.store).toStrictEqual({
      ...INITIAL_WORKSPACE_META_STATE,
      name,
      appId,
      url,
      clientLibPath,
      libraries: componentLibraries,
      version,
      appInstance: instance,
      revertableVersion,
      upgradableVersion,
      usedPlugins,
      icon,
      features,
      hasLock,
      initialised: true,
      hasAppPackage: true,
      pwa,
      embedSSO,
    })
  })

  it("Sync type support information to state", async ctx => {
    ctx.test.workspaceStore.syncClientTypeSupportPresets({
      preset: "information",
    })

    expect(ctx.test.store.typeSupportPresets).toStrictEqual({
      preset: "information",
    })
  })

  it("Sync component feature flags to state", async ctx => {
    ctx.test.workspaceStore.syncClientFeatures(clientFeaturesResp)

    expect(ctx.test.store.clientFeatures).toStrictEqual(clientFeaturesResp)
  })

  it("Sync workspace routes from the API", async ctx => {
    const coreScreen = getScreenFixture()
    const existingDocId = getScreenDocId()
    coreScreen._json._id = existingDocId

    const fakeRoutes = generateFakeRoutes([coreScreen.json()])
    const routeSpy = vi
      .spyOn(API, "fetchAppRoutes")
      .mockResolvedValue({ routes: fakeRoutes })

    await ctx.test.workspaceStore.syncWorkspaceRoutes()

    expect(routeSpy).toBeCalled()

    expect(ctx.test.store.routes).toStrictEqual(fakeRoutes)
  })

  it("Refresh only the used plugins from the API", async ctx => {
    const pkg = generateAppPackage({ plugins: 1 })
    ctx.test.workspaceStore.syncWorkspacePackage(pkg)
    const refreshed = generateAppPackage({ plugins: 2, name: "Renamed app" })
    const packageSpy = vi
      .spyOn(API, "fetchAppPackage")
      .mockResolvedValue(refreshed)

    await ctx.test.workspaceStore.refreshUsedPlugins()

    expect(packageSpy).toHaveBeenCalledWith(pkg.application.appId, null)
    expect(ctx.test.store.usedPlugins).toStrictEqual(
      refreshed.application.usedPlugins
    )
    expect(ctx.test.store.name).toBe(pkg.application.name)
  })

  it("Sync workspace metadata after socket update", ctx => {
    const fakeMetadata = {
      name: "updated_name",
      url: "/update-url",
      icon: {
        name: "Launch",
        color: "var(--spectrum-global-color-orange-600)",
      },
    }

    ctx.test.workspaceStore.syncMetadata(fakeMetadata)

    expect(ctx.test.store).toStrictEqual({
      ...INITIAL_WORKSPACE_META_STATE,
      ...fakeMetadata,
    })
  })
})
