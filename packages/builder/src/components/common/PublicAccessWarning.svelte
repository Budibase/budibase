<script lang="ts">
  import { Icon } from "@budibase/bbui"

  export let resource: "table" | "query"
</script>

<span
  class="warning"
  role="status"
  aria-label={resource === "table"
    ? "Public table: anyone can read or change rows"
    : "Public query: anyone can run it"}
>
  <Icon name="warning" size="S" />
  Public access is risky
</span>

<style>
  .warning {
    display: inline-flex;
    align-items: center;
    gap: var(--spacing-s);
    padding: var(--spacing-s) var(--spacing-m);
    border: 1px solid var(--spectrum-global-color-orange-500);
    border-radius: 999px;
    background: var(--spectrum-global-color-orange-100);
    color: var(--spectrum-global-color-orange-900);
    font-size: 12px;
    line-height: 1.4;
    white-space: nowrap;
  }
</style>
