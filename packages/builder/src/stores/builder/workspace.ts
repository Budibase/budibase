import { API } from "@/api"
import {
  AppScript,
  AutomationSettings,
  EmbedSSOConfig,
  Plugin,
  PWAManifest,
  UpdateWorkspaceRequest,
  Workspace,
  WorkspaceFeatures,
  WorkspaceIcon,
} from "@budibase/types"
import { get } from "svelte/store"
import { initialise, navigationStore, workspaceAppStore } from "."
import { screenStore } from "./screens"
import { BudiStore } from "../BudiStore"

interface ClientFeatures {
  spectrumThemes: boolean
  intelligentLoading: boolean
  deviceAwareness: boolean
  state: boolean
  rowSelection: boolean
  customThemes: boolean
  devicePreview: boolean
  messagePassing: boolean
  continueIfAction: boolean
  showNotificationAction: boolean
  sidePanel: boolean
}

interface TypeSupportPresets {
  [key: string]: any
}

export interface WorkspaceMetaState {
  appId: string
  name: string
  url: string
  libraries: string[]
  clientFeatures: ClientFeatures
  typeSupportPresets: TypeSupportPresets
  features: WorkspaceFeatures
  clientLibPath: string
  hasLock: boolean
  appInstance: { _id: string } | null
  initialised: boolean
  hasAppPackage: boolean
  usedPlugins: Plugin[]
  automations: AutomationSettings
  routes: { [key: string]: any }
  version?: string
  revertableVersion?: string
  upgradableVersion?: string
  icon?: WorkspaceIcon
  pwa?: PWAManifest
  scripts: AppScript[]
  embedAllowedOrigins: string[]
  embedSSO?: EmbedSSOConfig
}

export const INITIAL_WORKSPACE_META_STATE: WorkspaceMetaState = {
  appId: "",
  name: "",
  url: "",
  libraries: [],
  clientFeatures: {
    spectrumThemes: false,
    intelligentLoading: false,
    deviceAwareness: false,
    state: false,
    rowSelection: false,
    customThemes: false,
    devicePreview: false,
    messagePassing: false,
    continueIfAction: false,
    showNotificationAction: false,
    sidePanel: false,
  },
  typeSupportPresets: {},
  features: {
    componentValidation: false,
    disableUserMetadata: false,
    suppressErrorNotifications: false,
  },
  clientLibPath: "",
  hasLock: true,
  appInstance: null,
  initialised: false,
  hasAppPackage: false,
  usedPlugins: [],
  automations: {},
  routes: {},
  pwa: {
    name: "",
    short_name: "",
    description: "",
    icons: [],
    background_color: "",
    theme_color: "",
    start_url: "",
    scope: "",
    screenshots: [],
  },
  scripts: [],
  embedAllowedOrigins: [],
}

export class WorkspaceMetaStore extends BudiStore<WorkspaceMetaState> {
  private refreshGeneration = 0

  constructor() {
    super(INITIAL_WORKSPACE_META_STATE)
  }

  reset() {
    this.refreshGeneration++
    this.store.set({ ...INITIAL_WORKSPACE_META_STATE })
  }

  syncWorkspace(workspace: Workspace) {
    this.refreshGeneration++
    this.update(state => ({
      ...state,
      name: workspace.name,
      appId: workspace.appId,
      url: workspace.url || "",
      libraries: workspace.componentLibraries,
      version: workspace.version,
      appInstance: workspace.instance,
      revertableVersion: workspace.revertableVersion,
      upgradableVersion: workspace.upgradableVersion,
      usedPlugins: workspace.usedPlugins || [],
      icon: workspace.icon,
      features: {
        ...INITIAL_WORKSPACE_META_STATE.features,
        ...workspace.features,
      },
      initialised: true,
      automations: workspace.automations || {},
      hasAppPackage: true,
      pwa: workspace.pwa,
      scripts: workspace.scripts || [],
      embedAllowedOrigins: workspace.embedAllowedOrigins || [],
      embedSSO: workspace.embedSSO,
    }))
  }

  syncWorkspacePackage(pkg: {
    application: Workspace
    clientLibPath: string
    hasLock: boolean
  }) {
    const { application, clientLibPath, hasLock } = pkg
    this.update(state => ({
      ...state,
      hasLock,
      clientLibPath,
    }))
    this.syncWorkspace(application)
  }

  syncClientFeatures(features: Partial<ClientFeatures>) {
    this.update(state => ({
      ...state,
      clientFeatures: {
        ...INITIAL_WORKSPACE_META_STATE.clientFeatures,
        ...features,
      },
    }))
  }

  syncClientTypeSupportPresets(typeSupportPresets: TypeSupportPresets) {
    this.update(state => ({
      ...state,
      typeSupportPresets,
    }))
  }

  async syncWorkspaceRoutes() {
    const resp = await API.fetchAppRoutes()
    this.update(state => ({
      ...state,
      routes: resp.routes,
    }))
  }

  async updateWorkspace(updates: UpdateWorkspaceRequest) {
    const workspace = await API.saveAppMetadata(get(this.store).appId, updates)
    this.syncWorkspace(workspace)
  }

  // Returned from socket
  syncMetadata(metadata: { name: string; url: string; icon?: WorkspaceIcon }) {
    const { name, url, icon } = metadata
    this.update(state => ({
      ...state,
      name,
      url,
      icon,
      pwa: {
        ...state.pwa,
        name: state.pwa?.name || "",
        short_name: state.pwa?.short_name || "",
        description: state.pwa?.description || "",
        icons: state.pwa?.icons || [],
        background_color: state.pwa?.background_color || "",
        theme_color: state.pwa?.theme_color || "",
        start_url: state.pwa?.start_url || "",
        scope: state.pwa?.scope || "",
        screenshots: state.pwa?.screenshots || [],
      },
    }))
  }

  async refresh() {
    const { appId } = get(this.store)
    const refreshGeneration = ++this.refreshGeneration
    const { selectedScreenId } = get(screenStore)
    const appPackage = await API.fetchAppPackage(
      appId,
      selectedScreenId ?? null
    )
    if (
      refreshGeneration !== this.refreshGeneration ||
      get(this.store).appId !== appId
    ) {
      return false
    }
    await initialise(appPackage)
    return true
  }

  async refreshWorkspaceAppNavigation() {
    const { selectedWorkspaceApp } = get(workspaceAppStore)
    if (!selectedWorkspaceApp) {
      return
    }

    const { navigation } = await API.workspaceApp.find(
      selectedWorkspaceApp._id!
    )
    navigationStore.syncAppNavigation(navigation)
  }
}

export const workspaceStore = new WorkspaceMetaStore()
