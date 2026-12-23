<script lang="ts">
  import { users, type UserRoleDetails } from "@/stores/portal/users"
  import { roles } from "@/stores/builder"
  import { Constants } from "@budibase/frontend-core"
  import { workspaceRoleLabel, type WorkspaceAccess } from "../workspaceAccess"

  interface RoleRow extends UserRoleDetails {
    workspaceAccess?: WorkspaceAccess
  }

  let { row }: { row: RoleRow } = $props()

  const role = $derived(
    Constants.ExtendedBudibaseRoleOptions.find(
      option => option.value === users.getUserRole(row)
    )
  )
  const label = (roleId: string) =>
    workspaceRoleLabel({ roleId, roles: $roles })
  const summary = $derived.by(() => {
    const access = row.workspaceAccess
    if (!access) return role?.label || "Not available"
    if (row.admin?.global || row.builder?.global) {
      return `${role?.label} · All workspaces`
    }
    const { direct, groups } = access
    const count = groups.length
    const groupCount = `${count} ${count === 1 ? "group" : "groups"}`
    const groupEdit = groups.some(
      group => group.role === Constants.Roles.CREATOR
    )
    if (direct && direct !== Constants.Roles.CREATOR && groupEdit) {
      return `Can edit via group · Direct ${label(direct)}`
    }
    if (direct) {
      return `${label(direct)} · Direct${count ? " + " + groupCount : ""}`
    }
    if (count === 1) return `${label(groups[0].role)} · via ${groups[0].name}`
    if (groupEdit) return `Can edit · ${groupCount}`
    return count ? groupCount : "Assignment unavailable"
  })
  const tooltip = $derived(
    row.workspaceAccess
      ? [
          summary,
          ...row.workspaceAccess.groups.map(
            group => `${group.name} · ${label(group.role)}`
          ),
        ].join("\n")
      : Constants.BudibaseRoleOptions.find(
          option => option.value === role?.value
        )?.subtitle
  )
</script>

{#if row.workspaceAccess}
  <div class="access" title={tooltip}>
    {summary}{row.workspaceAccess.groupsMissing
      ? " · Group details incomplete"
      : ""}
  </div>
{:else}
  <!-- bbui Table uses on:click, so stop propagation before row selection. -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <div on:click|stopPropagation title={tooltip}>{summary}</div>
{/if}

<style>
  .access {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
</style>
