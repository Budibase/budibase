<script>
  import {
    DetailSummary,
    ActionButton,
    Drawer,
    Button,
    notifications,
    AbsTooltip,
    Icon,
    Body,
  } from "@budibase/bbui"
  import { selectedScreen, componentStore } from "@/stores/builder"
  import ClientBindingPanel from "@/components/common/bindings/ClientBindingPanel.svelte"
  import {
    getBindableProperties,
    readableToRuntimeBinding,
    runtimeToReadableBinding,
  } from "@/dataBinding"
  import { builderStore } from "@/stores/builder"
  import PropertyControl from "@/components/design/settings/controls/PropertyControl.svelte"
  import { getComponentForSetting } from "@/components/design/settings/componentSettingsRegistry"
  import { findComponentPath } from "@/helpers/components"

  export let componentInstance
  export let componentDefinition
  export let iconTooltip
  export let componentTitle
  export let onSave = null
  export let showSelectors = true

  let tempValue
  let drawer

  const selectorSettings = [
    {
      key: "_customClasses",
      label: "CSS classes",
      info: "Separate multiple classes with commas.",
      placeholder: "my-component",
    },
    {
      key: "_customId",
      label: "HTML ID",
      info: "Unique ID, no spaces.",
      placeholder: "my-component-id",
    },
  ]

  $: bindings = getBindableProperties(
    $selectedScreen,
    $componentStore.selectedComponentId
  )

  $: icon = componentDefinition?.icon

  $: isInsideRepeater =
    showSelectors &&
    findComponentPath($selectedScreen?.props, componentInstance?._id).some(
      component =>
        ["/repeater", "/repeaterblock"].some(type =>
          component._component?.endsWith(type)
        )
    )

  $: highlighted = $builderStore.highlightedSetting?.key === "_styles"

  const openDrawer = () => {
    tempValue = runtimeToReadableBinding(
      bindings,
      componentInstance?._styles?.custom
    )
    drawer.show()
  }

  const save = async () => {
    try {
      const value = readableToRuntimeBinding(bindings, tempValue)
      if (onSave) {
        await onSave(value)
      } else {
        await componentStore.updateCustomStyle(value)
      }
    } catch (error) {
      notifications.error("Error updating custom style")
    }
    drawer.hide()
  }

  const updateSelector = async (setting, value) => {
    try {
      const selectorValue =
        setting.key === "_customId" && typeof value === "string"
          ? value.trim()
          : value
      if (
        setting.key === "_customId" &&
        typeof selectorValue === "string" &&
        /\s/.test(selectorValue)
      ) {
        notifications.error("HTML IDs cannot contain spaces")
        return
      }
      await componentStore.updateSetting(setting.key, selectorValue)
    } catch (error) {
      notifications.error("Error updating CSS selector")
    }
  }
</script>

<DetailSummary
  name={`Custom CSS${componentInstance?._styles?.custom ? " *" : ""}`}
  collapsible={false}
>
  <div class:highlighted>
    <ActionButton on:click={openDrawer}>Edit custom CSS</ActionButton>
  </div>
</DetailSummary>
{#if showSelectors}
  <DetailSummary name="CSS selectors" collapsible={false}>
    <div class="settings">
      {#each selectorSettings as setting (setting.key)}
        <PropertyControl
          type="text"
          control={getComponentForSetting({ type: "text" })}
          label={setting.label}
          key={setting.key}
          value={componentInstance[setting.key]}
          onChange={value => updateSelector(setting, value)}
          info={setting.key === "_customId" && isInsideRepeater
            ? "IDs in repeaters are duplicated. Use a CSS class instead."
            : setting.info}
          disableBindings
          props={{ placeholder: setting.placeholder }}
          {bindings}
          {componentInstance}
          {componentDefinition}
        />
      {/each}
    </div>
  </DetailSummary>
{/if}
{#key componentInstance?._id}
  <Drawer bind:this={drawer} title="Custom CSS" on:drawerHide on:drawerShow>
    <svelte:fragment slot="description">
      <div class="header">
        Your CSS will overwrite styles for:
        {#if icon}
          <AbsTooltip type="info" text={iconTooltip}>
            <Icon
              color={`var(--spectrum-global-color-gray-600)`}
              size="S"
              name={icon}
            />
          </AbsTooltip>
          <Body size="S"><b>{componentTitle || ""}</b></Body>
        {/if}
      </div>
    </svelte:fragment>
    <Button cta slot="buttons" on:click={save}>Save</Button>
    <svelte:component
      this={ClientBindingPanel}
      slot="body"
      value={tempValue}
      on:change={event => (tempValue = event.detail)}
      allowJS
      {bindings}
      autofocusEditor={true}
    />
  </Drawer>
{/key}

<style>
  .header {
    display: flex;
    flex-direction: row;
    justify-content: space-between;
    align-items: center;
    gap: var(--spacing-m);
  }

  .settings {
    display: flex;
    flex-direction: column;
    justify-content: flex-start;
    align-items: stretch;
    gap: 8px;
  }

  .highlighted {
    background: var(--spectrum-global-color-gray-300);
    border-left: 4px solid var(--spectrum-semantic-informative-color-background);
    transition:
      background 130ms ease-out,
      border-color 130ms ease-out;
    margin: -4px calc(-1 * var(--spacing-xl));
    padding: 4px var(--spacing-xl) 4px calc(var(--spacing-xl) - 4px);
  }
</style>
