<script lang="ts">
  import { Icon, Link } from "@budibase/bbui"

  export let resource: "table" | "view" | "query"
</script>

<div class="banner" role="status">
  <div class="warning-content">
    <Icon name="warning" size="S" />
    {#if resource === "table"}
      <strong>This table is public.</strong>
      <span>Anyone can read and change its rows, even outside your app.</span>
    {:else if resource === "view"}
      <strong>This view is public.</strong>
      <span>Anyone can read and change its rows, even outside your app.</span>
    {:else}
      <strong>This query is public.</strong>
      <span
        >Anyone can run it, even outside your app. Check what data it returns or
        changes.</span
      >
    {/if}
  </div>
  <Link
    href="https://docs.budibase.com/docs/using-public-permissions"
    target="_blank"
    rel="noopener noreferrer">Using public permissions guide ↗</Link
  >
</div>

<style>
  .banner {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    padding: var(--spacing-m) var(--spacing-l);
    background: var(--spectrum-global-color-orange-100);
    color: var(--spectrum-global-color-orange-900);
    justify-content: space-between;
    font-size: var(--font-size-m);
    gap: var(--spacing-m);
  }

  .warning-content {
    display: flex;
    gap: var(--spacing-m);
    flex-wrap: wrap;
  }

  .banner :global(.spectrum-Link) {
    font-size: inherit;
  }
</style>
