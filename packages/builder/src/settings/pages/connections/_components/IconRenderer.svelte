<script lang="ts">
  import { Icon } from "@budibase/bbui"
  import type { UIWorkspaceConnection } from "@/types/workspaceConnections"

  interface Props {
    row: UIWorkspaceConnection
  }

  let { row }: Props = $props()

  let icon = $derived(row?.icon)
</script>

<div class="connection-icon">
  {#if icon?.type == "icon"}
    <Icon name={icon.value} />
  {:else if icon?.type == "asset"}
    <img src={icon.value} alt="icon" height={18} width={18} />
  {:else}
    <Icon name="lock-simple" />
  {/if}
</div>

<style>
  .connection-icon {
    display: flex;
  }
</style>
