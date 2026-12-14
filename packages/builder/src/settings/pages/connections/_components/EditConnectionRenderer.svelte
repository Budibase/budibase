<script lang="ts">
  import { ActionButton } from "@budibase/bbui"
  import { bb } from "@/stores/bb"
  import type { UIWorkspaceConnection } from "@/types/workspaceConnections"

  interface Props {
    row: UIWorkspaceConnection
  }

  let { row }: Props = $props()
</script>

<ActionButton
  size="S"
  on:click={() => {
    bb.settings(`/connections/api-connections/${row.sourceId}`)
  }}
>
  Edit
</ActionButton>
