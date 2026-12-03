import { get, writable } from "svelte/store"
import { PluginSource } from "@/constants/index"
import {
  Plugin,
  PluginUpdateInfo,
  PluginUpdateApplyRequest,
  PluginUpdateApplyResponse,
} from "@budibase/types"
import { API } from "@/api"
import { componentStore, workspaceStore } from "@/stores/builder"

export function createPluginsStore() {
  const { subscribe, set, update } = writable<Plugin[]>([])
  const updatesStore = writable<PluginUpdateInfo[]>([])

  async function load() {
    const plugins: Plugin[] = await API.getPlugins()
    set(plugins)
  }

  // Settings opens over the workspace, so the builder's component list and the
  // preview's plugin scripts would otherwise only pick up plugin changes on a
  // page reload
  async function refreshWorkspacePlugins() {
    try {
      await Promise.all([
        componentStore.refreshDefinitions(get(workspaceStore).appId),
        workspaceStore.refreshUsedPlugins(),
      ])
    } catch (err) {
      console.error("Failed to refresh the workspace's plugins", err)
    }
  }

  // Bulk delete skips the refresh per plugin and refreshes once at the end, so
  // overlapping refreshes can't leave an older plugin list in place
  async function deletePlugin(
    pluginId: string,
    { refresh = true }: { refresh?: boolean } = {}
  ) {
    await API.deletePlugin(pluginId)
    update(state => {
      state = state.filter(existing => existing._id !== pluginId)
      return state
    })
    if (refresh) {
      await refreshWorkspacePlugins()
    }
  }

  async function createPlugin(
    source: string,
    url: string,
    auth: string | Record<string, unknown> | null = null
  ) {
    let pluginData: any = {
      source,
      url,
    }

    switch (source) {
      case PluginSource.URL:
        pluginData.headers = auth
        break
      case PluginSource.GITHUB:
        pluginData.githubToken = auth
        break
    }

    let res = await API.createPlugin(pluginData)
    let newPlugin = res.plugin
    update(state => {
      const currentIdx = state.findIndex(plugin => plugin._id === newPlugin._id)
      if (currentIdx >= 0) {
        state.splice(currentIdx, 1, newPlugin)
      } else {
        state.push(newPlugin)
      }
      return state
    })
    await refreshWorkspacePlugins()
  }

  async function uploadPlugin(file: File) {
    if (!file) {
      return
    }
    let data = new FormData()
    data.append("file", file)
    let resp = await API.uploadPlugin(data)
    let newPlugin = resp.plugins[0]
    update(state => {
      const currentIdx = state.findIndex(plugin => plugin._id === newPlugin._id)
      if (currentIdx >= 0) {
        state.splice(currentIdx, 1, newPlugin)
      } else {
        state.push(newPlugin)
      }
      return state
    })
    await refreshWorkspacePlugins()
  }

  async function checkUpdates(token?: string) {
    const response = await API.checkPluginUpdates(token)
    updatesStore.set(response.updates || [])
    return response
  }

  async function applyUpdates(
    body: PluginUpdateApplyRequest = {},
    token?: string
  ): Promise<PluginUpdateApplyResponse> {
    const response = await API.applyPluginUpdates(body)
    await load()
    await refreshWorkspacePlugins()
    await checkUpdates(token)
    return response
  }
  return {
    subscribe,
    load,
    createPlugin,
    deletePlugin,
    uploadPlugin,
    updates: {
      subscribe: updatesStore.subscribe,
    },
    checkUpdates,
    applyUpdates,
    refresh: refreshWorkspacePlugins,
  }
}

export const plugins = createPluginsStore()
