<script lang="ts">
  import { ActionButton } from "@budibase/bbui"
  import type { RestTemplate } from "@budibase/types"
  import { bb } from "@/stores/bb"

  interface Props {
    row: RestTemplate
  }

  let { row }: Props = $props()
</script>

<ActionButton
  size="S"
  on:click={() => bb.settings(`/connections/apis/new/${row.id}`)}
>
  Connect
</ActionButton>
