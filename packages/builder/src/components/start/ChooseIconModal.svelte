<script lang="ts">
  import {
    ColorPicker,
    Icon,
    Label,
    ModalContent,
    Helpers,
  } from "@budibase/bbui"
  import { createEventDispatcher } from "svelte"

  interface Props {
    name: string
    color: string
  }

  let { name = $bindable(), color = $bindable() }: Props = $props()

  const dispatch = createEventDispatcher<{ change: Props }>()
  const iconsList = [
    "dots-nine",
    "pencil-ruler",
    "funnel-simple",
    "app-store-logo",
    "briefcase",
    "money",
    "shopping-cart",
    "list",
    "question",
    "monitor",
    "columns",
    "folder",
    "city",
    "magnifying-glass",
    "rocket-launch",
    "car",
    "camera",
    "bug",
    "snowflake",
    "calculator",
    "calendar-dots",
    "chart-donut",
    "chart-bar-horizontal",
    "users-three",
  ]

  const phosphorIcon = $derived(Helpers.getPhosphorIcon(name))

  const save = async () => {
    dispatch("change", { color, name })
  }
</script>

<ModalContent title="Edit Icon" confirmText="Save" onConfirm={save}>
  <div class="scrollable-icons">
    <div class="title-spacing">
      <Label>Select an icon</Label>
    </div>
    <div class="grid">
      {#each iconsList as item}
        <button
          type="button"
          aria-label={item}
          aria-pressed={item === phosphorIcon}
          class="icon-item"
          class:selected={item === phosphorIcon}
          onclick={() => (name = item)}
        >
          <Icon
            name={item}
            size="L"
            hoverable
            hoverColor={"var(--spectrum-global-color-blue-600)"}
          />
        </button>
      {/each}
    </div>
  </div>
  <div class="color-selection">
    <div>
      <Label>Select a color</Label>
    </div>
    <div class="color-selection-item">
      <ColorPicker bind:value={color} on:change={e => (color = e.detail)} />
    </div>
  </div>
</ModalContent>

<style>
  .scrollable-icons {
    overflow-y: auto;
    height: 230px;
  }

  .grid {
    display: grid;
    grid-gap: 20px;
    grid-template-columns: 1fr 1fr 1fr 1fr 1fr;
  }

  .color-selection {
    display: flex;
    align-items: center;
  }

  .color-selection-item {
    margin-left: 20px;
  }

  .title-spacing {
    margin-bottom: 20px;
  }

  .icon-item {
    background: none;
    border: none;
    padding: 0;
    color: inherit;
    text-align: left;
    cursor: pointer;
  }
  .icon-item.selected {
    color: var(--spectrum-global-color-blue-600);
  }
</style>
