import { writable } from "svelte/store"
import { API, productionAPI } from "@/api"
import { Roles } from "@/constants/backend"

export const createPublicTableStatus = () => {
  const { subscribe, set } = writable(false)
  let latestRequestId = 0

  const load = async (tableId: string | undefined, productionMode: boolean) => {
    const requestId = ++latestRequestId
    set(false)
    if (!tableId) return

    try {
      const response = await (
        productionMode ? productionAPI : API
      ).getPermissionForResource(tableId)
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
