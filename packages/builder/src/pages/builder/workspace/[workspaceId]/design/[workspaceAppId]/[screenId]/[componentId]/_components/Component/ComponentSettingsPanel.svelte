<script>
  import "@/components/design/settings/componentSettings"
  import Panel from "@/components/design/Panel.svelte"
  import {
    selectedScreen,
    componentStore,
    selectedComponent,
    screenComponentErrors,
  } from "@/stores/builder"
  import { bb } from "@/stores/bb"
  import { auth } from "@/stores/portal"
  import { sdk } from "@budibase/shared-core"
  import ComponentSettingsSection from "./ComponentSettingsSection.svelte"
  import DesignSection from "./DesignSection.svelte"
  import CustomStylesSection from "./CustomStylesSection.svelte"
  import ConditionalUISection from "./ConditionalUISection.svelte"
  import { getComponentName } from "@/helpers/components"
  import {
    getBindableProperties,
    getComponentBindableProperties,
  } from "@/dataBinding"
  import { ActionButton, InlineAlert, notifications } from "@budibase/bbui"
  import { capitalise } from "@/helpers"
  import { builderStore } from "@/stores/builder"

  const onUpdateName = async value => {
    try {
      await componentStore.updateSetting("_instanceName", value)
    } catch (error) {
      notifications.error("Error updating component name")
    }
  }

  $: componentInstance = $selectedComponent
  $: componentDefinition = componentStore.getDefinition(
    $selectedComponent?._component
  )
  $: bindings = getBindableProperties(
    $selectedScreen,
    $componentStore.selectedComponentId
  )

  $: componentBindings = getComponentBindableProperties(
    $selectedScreen,
    $componentStore.selectedComponentId
  )
  $: isScreen = $selectedComponent?._id === $selectedScreen?.props._id
  $: title = isScreen ? "Screen" : $selectedComponent?._instanceName

  let section = "settings"
  const tabs = ["settings", "styles", "conditions"]

  $: id = $selectedComponent?._id
  $: id, (section = tabs[0])
  $: componentName = getComponentName(componentInstance)
  $: missingPlugin = !!$screenComponentErrors[id]?.some(
    error => error.errorType === "missing-plugin"
  )
  $: pluginName = componentInstance?._component?.replace("plugin/", "")
  // Only Organisation admins can manage plugins in settings or through the API
  $: canInstallPlugins = !!$auth.user && sdk.users.isAdmin($auth.user)

  $: highlightedSetting = $builderStore.highlightedSetting
  $: conditionCount = componentInstance?._conditions?.length || 0
  $: disabledConditionCount =
    componentInstance?._conditions?.filter(condition => condition.disabled)
      .length || 0
  $: allConditionsDisabled =
    conditionCount > 0 && disabledConditionCount === conditionCount
  $: someConditionsDisabled =
    disabledConditionCount > 0 && disabledConditionCount < conditionCount
  $: conditionsStatusColor = allConditionsDisabled
    ? "var(--spectrum-semantic-negative-color-icon)"
    : someConditionsDisabled
      ? "var(--spectrum-semantic-notice-color-icon)"
      : "var(--spectrum-semantic-positive-color-icon)"
  $: if (highlightedSetting) {
    if (highlightedSetting.key === "_conditions") {
      section = "conditions"
    } else if (highlightedSetting.key === "_styles") {
      section = "styles"
    } else {
      section = "settings"
    }
  }
</script>

{#if $selectedComponent}
  {#key $selectedComponent._id}
    <Panel
      {title}
      icon={componentDefinition?.icon}
      iconTooltip={componentName}
      borderLeft
      wide
    >
      <span class="panel-title-content" slot="panel-title-content">
        <input
          class="input"
          value={title}
          title={componentName}
          placeholder={componentName}
          on:keypress={e => {
            if (e.key.toLowerCase() === "enter") {
              e.target.blur()
            }
          }}
          on:change={e => {
            onUpdateName(e.target.value)
          }}
        />
      </span>
      <span slot="panel-header-content">
        <div class="settings-tabs" class:hidden={missingPlugin}>
          {#each tabs as tab}
            {@const isConditionsTab = tab === "conditions"}
            <ActionButton
              size="M"
              quiet
              selected={section === tab}
              on:click={() => {
                section = tab
              }}
            >
              {#if isConditionsTab}
                <span class="conditions-tab-label">
                  {capitalise(tab)}
                  {#if conditionCount > 0}
                    <span
                      class="conditions-tab-dot"
                      style={`background-color: ${conditionsStatusColor};`}
                    />
                  {/if}
                </span>
              {:else}
                {capitalise(tab)}
              {/if}
            </ActionButton>
          {/each}
        </div>
      </span>
      {#if missingPlugin}
        <div class="missing-plugin">
          <InlineAlert
            type="info"
            header="Plugin not installed"
            message={`The "${pluginName}" plugin isn't installed, so this component can't be shown or configured. ${
              canInstallPlugins
                ? "Install the plugin again"
                : "Ask an Organisation admin to install it again"
            }, or delete this component.`}
            buttonText="Open plugins"
            onConfirm={canInstallPlugins
              ? () => bb.settings("/plugins")
              : undefined}
          />
        </div>
      {:else if section === "settings"}
        <ComponentSettingsSection
          {componentInstance}
          {componentDefinition}
          {bindings}
          {componentBindings}
          {isScreen}
        />
      {:else if section === "styles"}
        <DesignSection
          {componentInstance}
          {componentBindings}
          {componentDefinition}
          {bindings}
        />
        <CustomStylesSection
          {componentInstance}
          {componentDefinition}
          {bindings}
          iconTooltip={componentName}
          componentTitle={title}
        />
      {:else if section === "conditions"}
        <ConditionalUISection
          {componentInstance}
          {componentDefinition}
          {bindings}
          {componentBindings}
        />
      {/if}
    </Panel>
  {/key}
{/if}

<style>
  .settings-tabs {
    display: flex;
    gap: var(--spacing-xs);
    padding: 0 var(--spacing-l);
    padding-bottom: var(--spacing-l);
  }
  .settings-tabs.hidden {
    display: none;
  }
  .missing-plugin {
    padding: 0 var(--spacing-l);
  }
  .missing-plugin :global(.spectrum-InLineAlert-footer) {
    text-align: left;
  }
  .missing-plugin :global(.spectrum-InLineAlert-footer .spectrum-Button) {
    margin-left: 0;
  }
  .missing-plugin :global(.spectrum-InLineAlert > i) {
    float: left;
    padding-right: 4px;
  }
  .conditions-tab-label {
    display: inline-flex;
    align-items: center;
    gap: var(--spacing-xs);
  }
  .conditions-tab-dot {
    width: 8px;
    height: 8px;
    border-radius: 999px;
    flex-shrink: 0;
  }
  .input {
    color: var(--spectrum-global-color-gray-900);
    font-family: inherit;
    font-size: inherit;
    font-weight: 500;
    background-color: transparent;
    border: none;
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    position: relative;
    padding: 5px;
    right: 6px;
    border: 1px solid transparent;
    border-radius: 3px;
    transition:
      150ms background-color,
      150ms border-color,
      150ms color;
  }

  .input:hover,
  .input:focus {
    cursor: text;
    background-color: var(
      --spectrum-textfield-m-background-color,
      var(--spectrum-global-color-gray-50)
    );
    border: 1px solid white;
    border-color: var(
      --spectrum-textfield-m-border-color,
      var(--spectrum-alias-border-color)
    );
    color: var(
      --spectrum-textfield-m-text-color,
      var(--spectrum-alias-text-color)
    );
  }

  .panel-title-content {
    display: contents;
  }
  .input:focus {
    outline: none;
  }
  input::placeholder {
    color: var(--spectrum-global-color-gray-600);
  }
</style>
