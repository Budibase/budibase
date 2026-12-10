<script lang="ts">
  import { Icon } from "@budibase/bbui"
  import type { PluginTableRow } from "../types"

  interface Props {
    value: string
    row: PluginTableRow
  }

  let { value, row }: Props = $props()

  const icon = $derived(row?.schema?.schema?.icon)
  const friendlyName = $derived(row?.schema?.schema?.friendlyName)
</script>

<div class="container" title={value}>
  {#if icon}
    <Icon name={icon} />
  {/if}
  <div class="name">
    {friendlyName || value}
  </div>
</div>

<style>
  .container {
    flex: 1 1 auto;
    display: flex;
    flex-direction: row;
    justify-content: flex-start;
    align-items: center;
    gap: var(--spacing-m);
  }
  .name {
    flex: 1 1 auto;
    width: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
</style>
