<script lang="ts">
  import { Body } from "@budibase/bbui"
  import type { Snippet } from "svelte"

  let {
    description,
    children,
    testId,
  }: {
    description: string
    children?: Snippet
    testId?: string
  } = $props()
</script>

<div class="panel-intro" data-testid={testId}>
  <Body size="S" color="var(--spectrum-global-color-gray-700)">
    {description}
  </Body>
  {@render children?.()}
</div>

<style>
  .panel-intro {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--spacing-m);
    text-align: start;
  }
</style>
