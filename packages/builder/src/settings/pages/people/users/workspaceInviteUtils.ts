import { users } from "@/stores/portal/users"
import { groups as groupStore } from "@/stores/portal/groups"
import type { UserInfo } from "@/types"
import { Constants } from "@budibase/frontend-core"
import type { UserGroup } from "@budibase/types"
import { shouldSyncGlobalRole } from "./roleUtils"

export interface UserData {
  users: UserInfo[]
  groups: string[]
  assignToWorkspace?: boolean
}

export interface WorkspaceExistingUserResult {
  usersToInvite: UserInfo[]
  addedToWorkspaceEmails: string[]
  assignedCount: number
  failedCount: number
  emailFailureCount: number
}

export interface WorkspaceCreatedUserResult {
  addedToWorkspaceEmails: string[]
  assignedCount: number
  failedCount: number
}

export interface WorkspaceCreatedUser {
  _id: string
  email: string
}

export interface ExistingGroupAssignmentResult {
  newUsers: UserInfo[]
  assignedCount: number
  failedCount: number
}

export interface InvitePayloadUser {
  email: string
  builder: boolean
  creator: boolean
  admin: boolean
  groups: string[]
  apps?: Record<string, string>
}

export const dedupeUsersByEmail = (userData: UserData): UserData => {
  const usersByEmail = new Map<string, UserInfo>()
  for (const user of userData.users || []) {
    const email = user.email.toLowerCase()
    if (!usersByEmail.has(email)) {
      usersByEmail.set(email, user)
    }
  }
  return { ...userData, users: Array.from(usersByEmail.values()) }
}

export const buildWorkspaceInvitePayload = (
  usersForInvite: UserInfo[],
  groups: string[],
  workspaceId: string,
  assignToWorkspace = true,
  allGroups: UserGroup[] = []
): InvitePayloadUser[] => {
  return usersForInvite.map(user => {
    const workspaceRole = shouldUseGroupWorkspaceRole({
      workspaceId,
      role: user.role,
      appRole: user.appRole,
      selectedGroupIds: groups,
      allGroups,
    })
      ? undefined
      : getWorkspaceRole(workspaceId, user.role, user.appRole)
    return {
      email: user.email,
      builder: user.role === Constants.BudibaseRoles.Developer,
      creator: user.role === Constants.BudibaseRoles.Creator,
      admin: user.role === Constants.BudibaseRoles.Admin,
      groups,
      apps:
        assignToWorkspace && workspaceId && workspaceRole
          ? { [workspaceId]: workspaceRole }
          : undefined,
    }
  })
}

export const getWorkspaceRole = (
  workspaceId: string,
  role?: string,
  appRole?: string
) => {
  if (!workspaceId || !role) {
    return undefined
  }
  if (role === Constants.BudibaseRoles.Creator) {
    return Constants.Roles.CREATOR
  }
  if (role === Constants.BudibaseRoles.Admin) {
    return Constants.Roles.ADMIN
  }
  if (role === Constants.BudibaseRoles.AppUser) {
    return appRole || Constants.Roles.BASIC
  }
  return Constants.Roles.BASIC
}

interface ShouldUseGroupWorkspaceRoleParams {
  workspaceId: string
  role?: string
  appRole?: string
  selectedGroupIds?: string[]
  allGroups?: UserGroup[]
  useDefaultGroupFallback?: boolean
}

export const getEffectiveGroupIds = (
  selectedGroupIds: string[],
  allGroups: UserGroup[],
  useDefaultGroupFallback = true
) => {
  if (selectedGroupIds.length) {
    return selectedGroupIds
  }
  if (!useDefaultGroupFallback) {
    return []
  }
  const defaultGroupId = allGroups.find(group => group.isDefault)?._id
  return defaultGroupId ? [defaultGroupId] : []
}

export const shouldUseGroupWorkspaceRole = ({
  workspaceId,
  role,
  appRole,
  selectedGroupIds = [],
  allGroups = [],
  useDefaultGroupFallback = true,
}: ShouldUseGroupWorkspaceRoleParams) => {
  if (role !== Constants.BudibaseRoles.AppUser) {
    return false
  }

  if (!workspaceId) {
    return false
  }

  if (appRole && appRole !== Constants.Roles.BASIC) {
    return false
  }

  const effectiveGroupIds = getEffectiveGroupIds(
    selectedGroupIds,
    allGroups,
    useDefaultGroupFallback
  )
  if (!effectiveGroupIds.length) {
    return false
  }

  return effectiveGroupIds.some(groupId => {
    return !!allGroups.find(group => {
      return group._id === groupId && group.roles?.[workspaceId]
    })
  })
}

export const assignExistingUsersToWorkspace = async ({
  userData,
  workspaceId,
  allGroups = [],
  sendEmail,
}: {
  userData: UserData
  workspaceId: string
  allGroups?: UserGroup[]
  sendEmail: boolean
}): Promise<WorkspaceExistingUserResult> => {
  const dedupedUserData = dedupeUsersByEmail(userData)
  if (!workspaceId) {
    return {
      usersToInvite: dedupedUserData.users,
      addedToWorkspaceEmails: [],
      assignedCount: 0,
      failedCount: 0,
      emailFailureCount: 0,
    }
  }

  const existingUsers = (await users.fetch()) || []
  const existingByEmail = new Map(
    existingUsers.map(user => [user.email.toLowerCase(), user])
  )
  const effectiveGroupIds = getEffectiveGroupIds(
    dedupedUserData.groups,
    allGroups
  )
  const usersToInvite: UserInfo[] = []
  const groupManagedUsers: string[] = []
  const assignments: Promise<{
    email: string
    emailDeliveryFailed?: boolean
  }>[] = []

  for (const user of dedupedUserData.users) {
    const existingUser = existingByEmail.get(user.email.toLowerCase())
    if (!existingUser) {
      usersToInvite.push(user)
      continue
    }
    const currentGroupIds = existingUser.userGroups || []
    const groupIdsToAdd = effectiveGroupIds.filter(groupId => {
      return !currentGroupIds.includes(groupId)
    })
    const resultingGroupIds = [
      ...new Set([...currentGroupIds, ...effectiveGroupIds]),
    ]
    const useGroupWorkspaceRole = shouldUseGroupWorkspaceRole({
      workspaceId,
      role: user.role,
      appRole: user.appRole,
      selectedGroupIds: resultingGroupIds,
      allGroups,
      useDefaultGroupFallback: false,
    })
    const role = useGroupWorkspaceRole
      ? undefined
      : getWorkspaceRole(workspaceId, user.role, user.appRole)

    if (!role && !groupIdsToAdd.length) {
      groupManagedUsers.push(user.email)
      continue
    }
    if (existingUser._id) {
      assignments.push(
        users
          .inviteToWorkspace({
            userId: existingUser._id,
            role,
            groupIds: groupIdsToAdd,
            promoteToAdmin: shouldSyncGlobalRole(user.role, existingUser),
            sendEmail,
          })
          .then(result => ({ ...result, email: user.email }))
      )
    }
  }

  const assignmentResults = await Promise.allSettled(assignments)
  const assignedUsers = assignmentResults.flatMap(result =>
    result.status === "fulfilled" ? [result.value] : []
  )
  if (assignedUsers.length && effectiveGroupIds.length) {
    await groupStore.init()
  }
  const addedToWorkspaceEmails = [
    ...groupManagedUsers,
    ...assignedUsers.map(user => user.email),
  ]

  return {
    usersToInvite,
    addedToWorkspaceEmails,
    assignedCount: addedToWorkspaceEmails.length,
    emailFailureCount: assignedUsers.filter(user => user.emailDeliveryFailed)
      .length,
    failedCount: assignmentResults.filter(
      result => result.status === "rejected"
    ).length,
  }
}

export const assignExistingUsersToGroups = async (
  userData: UserData
): Promise<ExistingGroupAssignmentResult> => {
  const dedupedUserData = dedupeUsersByEmail(userData)
  const existingUsers = (await users.fetch()) || []
  const existingByEmail = new Map(
    existingUsers.map(user => [user.email.toLowerCase(), user])
  )
  const selectedGroupIds = dedupedUserData.groups || []
  const newUsers: UserInfo[] = []
  const assignments: Promise<void>[] = []

  for (const user of dedupedUserData.users) {
    const existingUser = existingByEmail.get(user.email.toLowerCase())
    if (!existingUser) {
      newUsers.push(user)
      continue
    }
    if (!existingUser._id || !selectedGroupIds.length) {
      continue
    }
    const currentGroupIds = existingUser.userGroups || []
    const groupIdsToAdd = selectedGroupIds.filter(
      groupId => !currentGroupIds.includes(groupId)
    )
    assignments.push(
      ...groupIdsToAdd.map(groupId =>
        groupStore.addUser(groupId, existingUser._id!)
      )
    )
  }

  const results = await Promise.allSettled(assignments)
  return {
    newUsers,
    assignedCount: results.filter(result => result.status === "fulfilled")
      .length,
    failedCount: results.filter(result => result.status === "rejected").length,
  }
}

export const assignCreatedUsersToWorkspace = async (
  createdUsers: WorkspaceCreatedUser[],
  sourceUsers: UserInfo[],
  workspaceId: string,
  selectedGroupIds: string[] = [],
  allGroups: UserGroup[] = []
): Promise<WorkspaceCreatedUserResult> => {
  if (!workspaceId || !createdUsers.length) {
    return {
      addedToWorkspaceEmails: [],
      assignedCount: 0,
      failedCount: 0,
    }
  }

  const sourceUsersByEmail = new Map(
    dedupeUsersByEmail({ users: sourceUsers, groups: [] }).users.map(user => [
      user.email.toLowerCase(),
      user,
    ])
  )
  const assignmentResults = await Promise.allSettled(
    createdUsers.map(async createdUser => {
      const matchingUser = sourceUsersByEmail.get(
        createdUser.email.toLowerCase()
      )
      const role = getWorkspaceRole(
        workspaceId,
        matchingUser?.role,
        matchingUser?.appRole
      )
      const useGroupWorkspaceRole = shouldUseGroupWorkspaceRole({
        workspaceId,
        role: matchingUser?.role,
        appRole: matchingUser?.appRole,
        selectedGroupIds,
        allGroups,
      })
      if (useGroupWorkspaceRole) {
        return null
      }
      if (!role) {
        return null
      }
      const fullUser = await users.get(createdUser._id)
      if (!fullUser?._rev) {
        throw new Error("User revision missing")
      }
      await users.addUserToWorkspace(createdUser._id, role, fullUser._rev)
      return createdUser.email
    })
  )

  const addedToWorkspaceEmails = assignmentResults
    .filter(
      (result): result is PromiseFulfilledResult<string | null> =>
        result.status === "fulfilled"
    )
    .map(result => result.value)
    .filter((email): email is string => !!email)

  return {
    addedToWorkspaceEmails,
    assignedCount: addedToWorkspaceEmails.length,
    failedCount: assignmentResults.filter(
      result => result.status === "rejected"
    ).length,
  }
}
