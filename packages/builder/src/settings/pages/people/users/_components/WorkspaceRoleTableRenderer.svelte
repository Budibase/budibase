<script lang="ts">
  import { StatusLight } from "@budibase/bbui"
  import { Constants } from "@budibase/frontend-core"
  import { roles } from "@/stores/builder"
  import { workspaceStore } from "@/stores/builder/workspace"
  import { sdk } from "@budibase/shared-core"
  import { workspaceRoleLabel } from "../workspaceAccess"

  interface Props {
    value: string
    row: {
      __skeleton?: boolean
      prodAppId?: string
    }
  }

  let { value, row }: Props = $props()

  const builtIn = $derived(
    [
      Constants.Roles.ADMIN,
      Constants.Roles.BASIC,
      Constants.Roles.POWER,
      Constants.Roles.PUBLIC,
    ].includes(value)
  )
  const activeWorkspace = $derived(
    !!$workspaceStore.appId &&
      row?.prodAppId ===
        sdk.workspaces.getProdWorkspaceID($workspaceStore.appId)
  )
  const role = $derived(
    builtIn || activeWorkspace ? $roles.find(x => x._id === value) : undefined
  )
</script>

{#if !row?.__skeleton}
  {#if value === Constants.Roles.GROUP}
    Controlled by group
  {:else if value === Constants.Roles.CREATOR}
    Can edit
  {:else}
    <StatusLight
      square
      color={role?.uiMetadata.color ||
        "var(--spectrum-global-color-static-magenta-400)"}
    >
      {#if role || builtIn}
        App role · {workspaceRoleLabel({ roleId: value, roles: $roles })}
      {:else}
        <span title={value}>Custom app role</span>
      {/if}
    </StatusLight>
  {/if}
{/if}
