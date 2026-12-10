<script lang="ts">
  import { users, type UserRoleDetails } from "@/stores/portal/users"
  import { roles } from "@/stores/builder"
  import { Constants } from "@budibase/frontend-core"
  import type { Role } from "@budibase/types"

  interface RoleRow extends UserRoleDetails {
    workspaceRole?: string
    workspaceRoleGroupRole?: string
  }

  interface Props {
    row: RoleRow
  }

  let { row }: Props = $props()

  const getRoleFromWorkspaceRole = (workspaceRole?: string) => {
    if (workspaceRole === Constants.Roles.CREATOR) {
      return Constants.BudibaseRoles.Creator
    }
    if (workspaceRole) {
      return Constants.BudibaseRoles.AppUser
    }
    return undefined
  }

  const canWorkspaceRoleOverrideGlobalRole = (globalRole: string) => {
    return (
      globalRole === Constants.BudibaseRoles.AppUser ||
      globalRole === Constants.BudibaseRoles.Creator
    )
  }

  const globalRoleValue = $derived(users.getUserRole(row))
  const workspaceRoleValue = $derived(
    getRoleFromWorkspaceRole(row?.workspaceRole)
  )
  const roleValue = $derived(
    canWorkspaceRoleOverrideGlobalRole(globalRoleValue) && workspaceRoleValue
      ? workspaceRoleValue
      : globalRoleValue
  )
  const role = $derived(
    Constants.ExtendedBudibaseRoleOptions.find(x => x.value === roleValue)
  )
  const isBuiltInEndUserRole = (roleId: string) =>
    roleId === Constants.Roles.BASIC || roleId === Constants.Roles.ADMIN
  const getWorkspaceRoleLabel = (
    roleId: string | undefined,
    availableRoles: Role[]
  ) => {
    if (!roleId || roleId === Constants.Roles.BASIC) {
      return "Basic"
    }
    if (roleId === Constants.Roles.ADMIN) {
      return "Admin"
    }
    if (roleId === Constants.Roles.CREATOR) {
      return "Can edit"
    }
    const customRole = availableRoles.find(x => x._id === roleId)
    return customRole?.uiMetadata?.displayName || customRole?.name || roleId
  }
  const value = $derived(
    role?.value === Constants.BudibaseRoles.AppUser && row?.workspaceRole
      ? isBuiltInEndUserRole(row.workspaceRole)
        ? `${role.label}: ${getWorkspaceRoleLabel(row.workspaceRole, $roles)}`
        : getWorkspaceRoleLabel(row.workspaceRole, $roles)
      : role?.label || "Not available"
  )
  const groupUserValue = $derived(
    row?.workspaceRoleGroupRole
      ? `Group user: ${getWorkspaceRoleLabel(row.workspaceRoleGroupRole, $roles)}`
      : "Group user"
  )
  const tooltip = $derived(
    row?.builder?.allWorkspaces && roleValue === Constants.BudibaseRoles.Creator
      ? "Builder access to all workspaces."
      : Constants.BudibaseRoleOptions.find(option => option.value === roleValue)
          ?.subtitle || ""
  )
</script>

<!--
  These stay as on: directives. bbui Table attaches its row click with on:, and an onclick
  attribute is delegated to the root, so it would run after the row handler and could not stop it.
-->
{#if row?.workspaceRole === Constants.Roles.GROUP}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <div on:click|stopPropagation title={groupUserValue}>
    {groupUserValue}
  </div>
{:else}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <div on:click|stopPropagation title={tooltip}>
    {value}
  </div>
{/if}
