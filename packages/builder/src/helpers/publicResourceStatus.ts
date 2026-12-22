import { writable } from "svelte/store"
import { API, productionAPI } from "@/api"
import { Roles } from "@/constants/backend"

export const createPublicResourceStatus = () => {
  const { subscribe, set } = writable(false)
  let latestRequestId = 0

  const load = async (
    resourceId: string | undefined,
    productionMode: boolean
  ) => {
    const requestId = ++latestRequestId
    set(false)
    if (!resourceId) return

    try {
      const response = await (
        productionMode ? productionAPI : API
      ).getPermissionForResource(resourceId)
      // Only the newest request may update the banner.
      if (requestId !== latestRequestId) return
      set(
        Object.values(response.permissions || {}).some(
          permission => permission.role === Roles.PUBLIC
        )
      )
    } catch {
      if (requestId === latestRequestId) set(false)
    }
  }

  return { subscribe, load }
}
