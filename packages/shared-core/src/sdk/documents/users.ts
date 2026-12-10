import {
  ContextUser,
  DocumentType,
  InternalTable,
  SEPARATOR,
  User,
  UserAdminInfo,
  UserBuilderInfo,
  UserGroup,
  UserRoleInfo,
} from "@budibase/types"
import { getProdWorkspaceID } from "./workspaces"

export function isBuilder(
  user?: UserBuilderInfo & UserAdminInfo,
  workspaceId?: string
): boolean {
  return (
    isAdmin(user) ||
    !!(
      workspaceId &&
      user?.builder?.apps?.includes(getProdWorkspaceID(workspaceId))
    )
  )
}

export function canCreateApps(user: User | ContextUser): boolean {
  return isAdmin(user) || hasCreatorPermissions(user)
}

export function isAdmin(user?: UserAdminInfo): boolean {
  return hasAdminPermissions(user)
}

export function hasAppBuilderPermissions(
  user?: UserBuilderInfo & UserAdminInfo
): boolean {
  return !isAdmin(user) && !!user?.builder?.apps?.length
}

function hasAppCreatorPermissions(user?: Partial<UserRoleInfo>): boolean {
  if (!user) {
    return false
  }
  return !!Object.values(user.roles ?? {}).find(x => x === "CREATOR")
}

// Checks whether a user can build any workspace.
export function hasBuilderPermissions(
  user?: UserBuilderInfo & UserAdminInfo
): boolean {
  if (!user) {
    return false
  }
  return (
    isAdmin(user) ||
    hasAppBuilderPermissions(user) ||
    hasCreatorPermissions(user)
  )
}

// checks if a user is capable of being an admin
export function hasAdminPermissions(user?: UserAdminInfo): boolean {
  if (!user) {
    return false
  }
  return !!user.admin?.global
}

export function hasCreatorPermissions(user?: UserBuilderInfo): boolean {
  if (!user) {
    return false
  }
  return !!user.builder?.creator
}

export function isCreator(
  user?: UserBuilderInfo & UserAdminInfo & Partial<UserRoleInfo>
): boolean {
  if (!user) {
    return false
  }
  return (
    hasAdminPermissions(user) ||
    hasCreatorPermissions(user) ||
    hasAppBuilderPermissions(user) ||
    hasAppCreatorPermissions(user)
  )
}

export function getGlobalUserID(userId?: string): string | undefined {
  if (typeof userId !== "string") {
    return userId
  }
  const prefix = `${DocumentType.ROW}${SEPARATOR}${InternalTable.USER_METADATA}${SEPARATOR}`
  if (!userId.startsWith(prefix)) {
    return userId
  }
  return userId.split(prefix)[1]
}

export function containsUserID(value: string | undefined): boolean {
  if (typeof value !== "string") {
    return false
  }
  return value.includes(`${DocumentType.USER}${SEPARATOR}`)
}

function getUserGroups(userId: string | undefined, groups?: UserGroup[]) {
  return groups?.filter(group => group.users?.find(u => u._id === userId)) || []
}

export function getUserAppGroups(
  workspaceId: string,
  userId: string,
  groups?: UserGroup[]
) {
  const prodWorkspaceId = getProdWorkspaceID(workspaceId)
  const userGroups = getUserGroups(userId, groups)
  return userGroups.filter(group =>
    Object.keys(group.roles || {}).find(
      workspaceId => workspaceId === prodWorkspaceId
    )
  )
}

export function userAppAccessList(user: User, groups?: UserGroup[]) {
  const userGroups = getUserGroups(user._id, groups)
  const userGroupWorkspaces = userGroups.flatMap(userGroup =>
    Object.keys(userGroup.roles || {})
  )
  const fullList = [...Object.keys(user?.roles || {}), ...userGroupWorkspaces]
  return [...new Set(fullList)]
}
