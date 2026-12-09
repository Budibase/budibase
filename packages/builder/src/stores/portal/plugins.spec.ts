import { get, writable } from "svelte/store"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { PluginSource, PluginType, type Plugin } from "@budibase/types"
import { plugins } from "./plugins"

const mocks = vi.hoisted(() => ({
  createPlugin: vi.fn(),
  uploadPlugin: vi.fn(),
  deletePlugin: vi.fn(),
  getPlugins: vi.fn(),
  applyPluginUpdates: vi.fn(),
  checkPluginUpdates: vi.fn(),
  refreshDefinitions: vi.fn(),
  refreshUsedPlugins: vi.fn(),
}))

vi.mock("@/api", () => ({
  API: {
    createPlugin: mocks.createPlugin,
    uploadPlugin: mocks.uploadPlugin,
    deletePlugin: mocks.deletePlugin,
    getPlugins: mocks.getPlugins,
    applyPluginUpdates: mocks.applyPluginUpdates,
    checkPluginUpdates: mocks.checkPluginUpdates,
  },
}))

vi.mock("@/stores/builder", () => ({
  componentStore: { refreshDefinitions: mocks.refreshDefinitions },
  workspaceStore: {
    ...writable({ appId: "app_dev_workspace_1" }),
    refreshUsedPlugins: mocks.refreshUsedPlugins,
  },
}))

const plugin: Plugin = {
  _id: "plg_my-component",
  name: "my-component",
  description: "A component plugin",
  version: "1.0.0",
  source: PluginSource.URL,
  package: {},
  hash: "abc123",
  schema: { type: PluginType.COMPONENT },
}

describe("plugins store", () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    mocks.createPlugin.mockResolvedValue({ plugin })
    mocks.uploadPlugin.mockResolvedValue({ plugins: [plugin] })
    mocks.deletePlugin.mockResolvedValue({ message: "Plugin deleted." })
    mocks.getPlugins.mockResolvedValue([])
    mocks.applyPluginUpdates.mockResolvedValue({ updated: [], failed: [] })
    mocks.checkPluginUpdates.mockResolvedValue({ updates: [] })
    await plugins.load()
  })

  it.each([
    {
      action: "installing from a URL",
      run: () =>
        plugins.createPlugin(
          PluginSource.URL,
          "https://example.com/plugin.tar.gz"
        ),
    },
    {
      action: "uploading a file",
      run: () => plugins.uploadPlugin(new File(["plugin"], "plugin.tar.gz")),
    },
    {
      action: "deleting",
      run: () => plugins.deletePlugin(plugin._id!),
    },
    {
      action: "applying updates",
      run: () => plugins.applyUpdates(),
    },
    {
      action: "a refresh request",
      run: () => plugins.refresh(),
    },
  ])(
    "refreshes the open workspace's component definitions and used plugins after $action",
    async ({ run }) => {
      await run()

      expect(mocks.refreshDefinitions).toHaveBeenCalledExactlyOnceWith(
        "app_dev_workspace_1"
      )
      expect(mocks.refreshUsedPlugins).toHaveBeenCalledOnce()
    }
  )

  it.each([
    { refresh: "component definitions", mock: mocks.refreshDefinitions },
    { refresh: "used plugins", mock: mocks.refreshUsedPlugins },
  ])(
    "keeps the installed plugin when refreshing the $refresh fails",
    async ({ mock }) => {
      mock.mockRejectedValueOnce(new Error("Request failed"))

      await plugins.createPlugin(
        PluginSource.URL,
        "https://example.com/plugin.tar.gz"
      )

      expect(mock).toHaveBeenCalledOnce()
      expect(get(plugins)).toEqual([plugin])
    }
  )

  it("deletes without refreshing when the refresh is turned off", async () => {
    await plugins.deletePlugin(plugin._id!, { refresh: false })

    expect(mocks.deletePlugin).toHaveBeenCalledWith(plugin._id)
    expect(mocks.refreshDefinitions).not.toHaveBeenCalled()
    expect(mocks.refreshUsedPlugins).not.toHaveBeenCalled()
  })
})
