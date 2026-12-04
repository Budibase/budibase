<script lang="ts">
  import { Body, Icon } from "@budibase/bbui"
</script>

<details>
  <summary>
    <Icon name="warning-circle" size="XS" color="currentColor" hidden />
    Function safety
  </summary>
  <aside aria-label="Functions alpha trusted author warning">
    <Body size="S">
      Functions alpha is for trusted authors on self-hosted deployments. Code
      runs inside an automation worker with application credentials and network
      access. An isolate escape could expose credentials, files, and internal
      services. A native crash could stop the worker and its automations. Only
      grant authoring access to people you trust to write JavaScript automations.
    </Body>
  </aside>
</details>

<style>
  details {
    margin-inline-start: auto;
  }
  summary {
    display: flex;
    align-items: center;
    gap: var(--spacing-xs);
    width: fit-content;
    padding: var(--spacing-xs) var(--spacing-s);
    border-radius: var(--radius-s);
    color: var(--spectrum-global-color-gray-700);
    cursor: pointer;
    list-style: none;
  }
  summary::-webkit-details-marker {
    display: none;
  }
  summary:hover,
  details[open] > summary {
    color: var(--spectrum-global-color-gray-900);
  }
  summary:focus-visible {
    outline: 2px solid var(--spectrum-global-color-blue-500);
    outline-offset: 2px;
  }
  aside {
    position: absolute;
    z-index: 2;
    inset-block-end: calc(100% + var(--spacing-s));
    inset-inline-end: var(--spacing-m);
    box-sizing: border-box;
    inline-size: 26rem;
    max-inline-size: calc(100% - 2 * var(--spacing-m));
    padding: var(--spacing-m);
    border: 1px solid var(--spectrum-global-color-gray-300);
    border-radius: var(--radius-m);
    background: var(--spectrum-alias-background-color-primary);
    box-shadow: 0 1px 4px var(--drop-shadow);
  }
</style>
