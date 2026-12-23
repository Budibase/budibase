import { Constants } from "@budibase/frontend-core"
import type { Role, User, UserGroup } from "@budibase/types"

export interface GroupGrant {
  name: string
  role: string
}

export interface WorkspaceAccess {
  direct?: string
  groups: GroupGrant[]
  groupsMissing?: boolean
}

export const workspaceRoleOptions = Constants.BudibaseRoleOptions.filter(
  option =>
    option.value === Constants.BudibaseRoles.Creator ||
    option.value === Constants.BudibaseRoles.AppUser
)

// The server resolves competing roles. Keep each assignment visible for review.
export const getWorkspaceAssignments = ({
  user,
  groups,
}: {
  user: User
  groups: UserGroup[]
}) => {
  const assignments = new Map<string, WorkspaceAccess>()
  const forWorkspace = (id: string) => {
    let access = assignments.get(id)
    if (!access) {
      access = { groups: [] }
      assignments.set(id, access)
    }
    return access
  }

  for (const [id, role] of Object.entries(user.roles || {})) {
    if (role) forWorkspace(id).direct = role
  }
  for (const id of user.builder?.apps || []) {
    forWorkspace(id).direct = Constants.Roles.CREATOR
  }

  const memberships = new Set(user.userGroups)
  const memberGroups = groups.filter(
    group => group._id && memberships.has(group._id)
  )
  for (const group of memberGroups) {
    const grants = { ...group.roles }
    for (const id of group.builder?.apps || []) {
      grants[id] = Constants.Roles.CREATOR
    }
    for (const [id, role] of Object.entries(grants)) {
      if (role) forWorkspace(id).groups.push({ name: group.name, role })
    }
  }
  return {
    assignments,
    memberGroups,
    groupsMissing: memberships.size !== memberGroups.length,
  }
}

export const workspaceRoleLabel = ({
  roleId,
  roles,
}: {
  roleId: string
  roles: Role[]
}) => {
  if (roleId === Constants.Roles.CREATOR) return "Can edit"
  if (roleId === Constants.Roles.BASIC) return "Basic"
  if (roleId === Constants.Roles.ADMIN) return "Admin"
  const role = roles.find(item => item._id === roleId)
  return role?.uiMetadata?.displayName || role?.name || roleId
}

export const getAppRoleOptions = (roles: Role[]) => {
  const builtIns = [Constants.Roles.BASIC, Constants.Roles.ADMIN]
  const excluded = new Set([
    ...builtIns,
    Constants.Roles.CREATOR,
    Constants.Roles.GROUP,
    Constants.Roles.PUBLIC,
    Constants.Roles.BUILDER,
  ])
  const options = builtIns.map(value => ({
    value,
    label: workspaceRoleLabel({ roleId: value, roles }),
    color: roles.find(role => role._id === value)?.uiMetadata?.color,
  }))
  for (const role of roles) {
    if (role._id && !excluded.has(role._id)) {
      options.push({
        value: role._id,
        label: role.uiMetadata?.displayName || role.name || "Custom role",
        color:
          role.uiMetadata?.color ||
          "var(--spectrum-global-color-static-magenta-400)",
      })
    }
  }
  return options
}
