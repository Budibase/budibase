import { Constants } from "@budibase/frontend-core"
import { sdk } from "@budibase/shared-core"
import type { User } from "@budibase/types"

export const getRoleFlags = (role: string, currentUser?: User) => {
  if (
    [Constants.BudibaseRoles.Admin, Constants.BudibaseRoles.Owner].includes(
      role
    )
  ) {
    return { admin: { global: true }, builder: {} }
  }
  if (role === Constants.BudibaseRoles.Creator) {
    return {
      admin: { global: false },
      builder: {
        creator: true,
        apps: currentUser?.builder?.apps || [],
      },
    }
  }
  return {
    admin: { global: false },
    builder: { creator: false, apps: [] },
  }
}

export const shouldSyncGlobalRole = (role: string, user?: User) => {
  if (role !== Constants.BudibaseRoles.Admin) {
    return false
  }
  return !sdk.users.isAdmin(user)
}
