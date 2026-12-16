import {
  type APIClient,
  Constants,
  CookieUtils,
  createAPIClient,
} from "@budibase/frontend-core"
import { workspaceStore } from "@/stores/builder"
import { get } from "svelte/store"
import { auth, navigation } from "./stores/portal"
import { sdk, Header, ClientHeader } from "@budibase/shared-core"
import { withProjectAssignmentNotification } from "./helpers/projectAssignmentResults"

const newClient = (opts?: { production?: boolean }): APIClient => {
  const client = createAPIClient({
    attachHeaders: (headers, request) => {
      const isWorkspaceDeleteRequest =
        request?.method === "DELETE" &&
        /^\/api\/applications\/app_dev_/.test(request.url)

      const isWorkspaceDuplicateRequest =
        request?.method === "POST" &&
        /^\/api\/applications\/app_dev_[^/]+\/duplicate$/.test(request.url)

      // The workspace picker can target a different workspace via the URL.
      const workspaceId = get(workspaceStore).appId
      if (workspaceId) {
        if (!isWorkspaceDeleteRequest && !isWorkspaceDuplicateRequest) {
          headers[Header.WORKSPACE_ID] = opts?.production
            ? sdk.workspaces.getProdWorkspaceID(workspaceId)
            : workspaceId
        }
        headers[Header.CLIENT] = ClientHeader.BUILDER
      }

      // Add csrf token if authenticated
      const user: any = get(auth).user
      if (user?.csrfToken) {
        headers["x-csrf-token"] = user.csrfToken
      }
    },

    onError: error => {
      const { url, message, status, method, handled } = error || {}

      // Log any errors that we haven't manually handled
      if (!handled) {
        console.error("Unhandled error from API client", error)
        return
      }

      // Log all errors to console
      console.warn(`[Builder] HTTP ${status} on ${method}:${url}\n\t${message}`)

      // On 401 the server has explicitly rejected the credentials.
      // Clear the client session and let the layout redirect to login
      if (status === 401 && get(auth).user) {
        auth.clearSession()
        return
      }

      // Logout on 403's
      if (status === 403) {
        const isAuthenticated = !!get(auth).user
        if (isAuthenticated) {
          // Clear return URL to prevent redirect loops with invalid URLs
          CookieUtils.removeCookie(Constants.Cookies.ReturnUrl)
        }

        // Reload after removing cookie, go to login
        if (
          isAuthenticated &&
          !url.includes("self") &&
          !url.includes("login")
        ) {
          location.reload()
        }
      }
    },
    onMigrationDetected: workspaceId => {
      const updatingUrl = `/builder/workspace/updating/${workspaceId}`

      if (window.location.pathname === updatingUrl) {
        return
      }

      get(navigation)?.goto(
        `${updatingUrl}?returnUrl=${encodeURIComponent(window.location.pathname)}`
      )
    },
  })

  return {
    ...client,
    saveTable: withProjectAssignmentNotification(client.saveTable),
    saveQuery: withProjectAssignmentNotification(client.saveQuery),
    importQueries: withProjectAssignmentNotification(client.importQueries),
    saveScreen: withProjectAssignmentNotification(client.saveScreen),
    createDatasource: withProjectAssignmentNotification(
      client.createDatasource
    ),
    updateDatasource: withProjectAssignmentNotification(
      client.updateDatasource
    ),
    createAutomation: withProjectAssignmentNotification(
      client.createAutomation
    ),
    updateAutomation: withProjectAssignmentNotification(
      client.updateAutomation
    ),
    createAgent: withProjectAssignmentNotification(client.createAgent),
    updateAgent: withProjectAssignmentNotification(client.updateAgent),
    createAgentOperation: withProjectAssignmentNotification(
      client.createAgentOperation
    ),
    updateAgentOperation: withProjectAssignmentNotification(
      client.updateAgentOperation
    ),
    workspaceApp: {
      ...client.workspaceApp,
      create: withProjectAssignmentNotification(client.workspaceApp.create),
      update: withProjectAssignmentNotification(client.workspaceApp.update),
    },
    rowActions: {
      ...client.rowActions,
      create: withProjectAssignmentNotification(client.rowActions.create),
    },
  }
}

export const API = newClient()
export const productionAPI = newClient({ production: true })
