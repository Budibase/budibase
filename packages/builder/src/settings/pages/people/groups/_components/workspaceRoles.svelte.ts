/* global $state */
import { API } from "@/api"
import { getAppRoleOptions } from "../../users/workspaceAccess"

type Status = "loading" | "ready" | "failed"

export const createWorkspaceRoles = () => {
  let options = $state(getAppRoleOptions([]))
  let status = $state<Status>("loading")

  // Called from the modal's effect. Its cleanup cancels obsolete selections.
  const load = (workspaceId?: string) => {
    options = getAppRoleOptions([])
    if (!workspaceId) {
      status = "ready"
      return
    }
    status = "loading"
    let active = true
    API.getRolesForApp(workspaceId)
      .then(response => {
        if (!active) return
        if (!Array.isArray(response?.roles) || !response.roles.length) {
          status = "failed"
          return
        }
        options = getAppRoleOptions(response.roles)
        status = "ready"
      })
      .catch(() => {
        if (active) status = "failed"
      })
    return () => {
      active = false
    }
  }

  return {
    load,
    get options() {
      return options
    },
    get status() {
      return status
    },
  }
}
