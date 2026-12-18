<script lang="ts">
  import { Icon, Link } from "@budibase/bbui"
</script>

<div class="banner" role="status">
  <Icon name="warning" size="S" />
  <strong>This table is public.</strong>
  <span>Anyone can read and change its rows, even outside your app.</span>
  <Link
    href="https://docs.budibase.com/docs/using-public-tables"
    target="_blank"
    rel="noopener noreferrer">Using public tables guide ↗</Link
  >
</div>

<style>
  .banner {
    display: flex;
    flex: 0 0 auto;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--spacing-m);
    padding: var(--spacing-m) var(--spacing-l);
    border-bottom: 1px solid var(--spectrum-global-color-orange-500);
    background: var(--spectrum-global-color-orange-100);
    color: var(--spectrum-global-color-orange-900);
    font-size: 14px;
    line-height: 21px;
  }
  .banner :global(.spectrum-Link) {
    margin-left: auto;
    font-size: inherit;
    line-height: inherit;
    white-space: nowrap;
  }
</style>
