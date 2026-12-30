import { layoutStore } from "./layouts"
import { workspaceAppStore } from "./workspaceApps"
import { workspaceFavouriteStore } from "./workspaceFavourites"
import { workspaceStore } from "./workspace"
import { componentStore, selectedComponent } from "./components"
import { navigationStore } from "./navigation"
import { themeStore } from "./theme"
import { screenStore, selectedScreen, sortedScreens } from "./screens"
import { builderStore } from "./builder"
import { hoverStore } from "./hover"
import { previewStore } from "./preview"
import { workspaceDeploymentStore } from "./workspaceDeployment"
import {
  automationStore,
  selectedAutomation,
  automationHistoryStore,
  evaluationContext,
  MAX_STICKY_NOTES_PER_AUTOMATION,
} from "./automations"
import { userStore, userSelectedResourceMap, isOnlyUser } from "./users"
import { deploymentStore } from "./deployment"
import { contextMenuStore } from "./contextMenu"
import { snippets } from "./snippets"
import {
  screenComponentsList,
  screenComponentErrors,
  screenComponentErrorList,
} from "./screenComponent"

// Backend
import { tables } from "./tables"
import { views } from "./views"
import { viewsV2 } from "./viewsV2"
import { permissions } from "./permissions"
import { roles } from "./roles"
import { datasources } from "./datasources"
import { integrations } from "./integrations"
import { sortedIntegrations } from "./sortedIntegrations"
import { queries } from "./queries"
import { flags } from "./flags"
import { rowActions } from "./rowActions"
import componentTreeNodesStore from "./componentTreeNodes"
import { componentTreeSearchStore } from "./componentTreeSearch"
import { oauth2 } from "./oauth2"
import { recaptchaStore } from "./recaptcha"
import { dataEnvironmentStore, dataAPI } from "./dataEnvironment"
import { workspaceConnections } from "./workspaceConnection"

import { FetchAppPackageResponse } from "@budibase/types"
import { selectedAppUrls } from "./appUrls"
import { agentsStore } from "../portal"
import { restTemplates } from "./restTemplates"
export {
  componentTreeNodesStore,
  componentTreeSearchStore,
  layoutStore,
  workspaceStore,
  componentStore,
  navigationStore,
  themeStore,
  screenStore,
  selectedScreen,
  builderStore,
  userSelectedResourceMap,
  previewStore,
  automationStore,
  selectedAutomation,
  automationHistoryStore,
  MAX_STICKY_NOTES_PER_AUTOMATION,
  sortedScreens,
  userStore,
  isOnlyUser,
  deploymentStore,
  contextMenuStore,
  selectedComponent,
  tables,
  views,
  viewsV2,
  permissions,
  roles,
  datasources,
  integrations,
  sortedIntegrations,
  queries,
  flags,
  hoverStore,
  snippets,
  rowActions,
  evaluationContext,
  screenComponentsList,
  screenComponentErrors,
  screenComponentErrorList,
  oauth2,
  workspaceAppStore,
  selectedAppUrls,
  workspaceDeploymentStore,
  workspaceFavouriteStore,
  recaptchaStore,
  dataEnvironmentStore,
  dataAPI,
  restTemplates,
  workspaceConnections,
}

export const reset = () => {
  workspaceStore.reset()
  builderStore.reset()
  screenStore.reset()
  componentStore.reset()
  layoutStore.reset()
  navigationStore.reset()
  rowActions.reset()
  workspaceDeploymentStore.reset()
  workspaceAppStore.reset()
}

// A newer workspace must wait for every store write, even if one request fails.
const waitForStoreUpdates = async (updates: Promise<unknown>[]) => {
  const results = await Promise.allSettled(updates)
  const failure = results.find(result => result.status === "rejected")
  if (failure) {
    throw failure.reason
  }
}

const refreshBuilderData = async () => {
  await waitForStoreUpdates([
    agentsStore.init(),
    automationStore.actions.fetch(),
    datasources.init(),
    integrations.init(),
    queries.init(),
    restTemplates.fetchCustom(),
    tables.init(),
    roles.fetch(),
    flags.fetch(),
    workspaceAppStore.fetch(),
    workspaceDeploymentStore.fetch(),
  ])
}

const resetBuilderHistory = () => {
  screenStore.history.reset()
  automationHistoryStore.reset()
}

export const initialise = (
  pkg: FetchAppPackageResponse,
  selectedScreenId?: string
) =>
  workspaceStore.initialisePackage({
    pkg,
    load: async isCurrent => {
      const { application, recaptchaKey } = pkg
      recaptchaStore.syncRecaptcha(application, recaptchaKey)
      snippets.syncMetadata(application)
      await waitForStoreUpdates([
        workspaceStore.syncWorkspaceRoutes(),
        componentStore.refreshDefinitions(application?.appId),
      ])
      if (!isCurrent()) {
        return
      }
      builderStore.init(application)
      navigationStore.syncAppNavigation(application?.navigation)
      themeStore.syncAppTheme(application)
      screenStore.syncAppScreens(pkg, selectedScreenId)
      layoutStore.syncAppLayouts(pkg)
      await workspaceFavouriteStore.sync()
      if (isCurrent()) {
        resetBuilderHistory()
        await refreshBuilderData()
      }
    },
  })
