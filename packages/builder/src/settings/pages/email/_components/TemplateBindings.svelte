<script lang="ts">
  import { Body, Detail } from "@budibase/bbui"
  import { type GlobalTemplateBinding } from "@budibase/types"

  interface Props {
    bindings: GlobalTemplateBinding[] | undefined
    onBindingClick?: (binding: GlobalTemplateBinding) => void
  }

  let { bindings, onBindingClick = () => {} }: Props = $props()
</script>

<div class="bindings">
  {#each bindings || [] as binding}
    <!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
    <div class="binding" onclick={() => onBindingClick(binding)}>
      <Detail size="M">{binding.name}</Detail>
      <Body size="XS">{binding.description}</Body>
    </div>
  {/each}
</div>

<style>
  .bindings {
    display: flex;
    flex-direction: column;
    justify-content: flex-start;
    align-items: stretch;
    gap: var(--spacing-s);
    padding-right: var(--spacing-m);
    overflow-y: auto;
    max-height: 556px;
  }
  .binding {
    padding: var(--spacing-m);
    border-radius: 4px;
    background: var(--spectrum-global-color-gray-200);
    transition: background 130ms ease-out;
  }
  .binding:hover {
    cursor: pointer;
    background: var(--spectrum-global-color-gray-300);
  }
</style>
