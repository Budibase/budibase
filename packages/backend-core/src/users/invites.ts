import type { Invite, UserRoles } from "@budibase/types"
import { getAllWorkspaces } from "../db/utils"
import { getProdWorkspaceID } from "../docIds/conversions"

export interface InviteUserAssignments {
  roles: UserRoles
  admin: { global: boolean }
  builder?: Invite["info"]["builder"]
  userGroups?: string[]
}

/**
 * Translates the role/permission info stored against a pending invite into
 * the fields a User document needs
 */
export async function deriveUserFieldsFromInvite(
  info: Invite["info"]
): Promise<InviteUserAssignments> {
  const appRoles = { ...info.apps }
  // An unclaimed legacy invite grants only the workspaces present at redemption.
  const legacyDeveloper =
    !info.admin?.global &&
    info.builder &&
    typeof info.builder === "object" &&
    "global" in info.builder &&
    info.builder.global === true
  if (legacyDeveloper) {
    const ids = await getAllWorkspaces({ idsOnly: true })
    for (const id of ids) {
      appRoles[getProdWorkspaceID(id)] = "CREATOR"
    }
  }
  const creatorAppsFromRoles = Object.keys(appRoles).filter(
    appId => appRoles[appId] === "CREATOR"
  )

  const builderApps = [...(info.builder?.apps || []), ...creatorAppsFromRoles]
  const uniqueBuilderApps = [...new Set(builderApps)]
  const hasCreatorPerms =
    legacyDeveloper ||
    !!info.builder?.creator ||
    creatorAppsFromRoles.length > 0

  const assignments: InviteUserAssignments = {
    roles: appRoles,
    admin: { global: info.admin?.global || false },
  }

  if (info.builder || hasCreatorPerms || uniqueBuilderApps.length) {
    assignments.builder = {}
    if (hasCreatorPerms) {
      assignments.builder.creator = true
    }
    if (uniqueBuilderApps.length) {
      assignments.builder.apps = uniqueBuilderApps
    }
  }

  if (info.userGroups?.length) {
    assignments.userGroups = info.userGroups
  }

  return assignments
}
