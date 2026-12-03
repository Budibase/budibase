<script lang="ts">
  import {
    Detail,
    Body,
    Icon,
    notifications,
    Tags,
    Tag,
    Search,
  } from "@budibase/bbui"
  import {
    AutomationActionStepId,
    BlockDefinitionTypes,
    isBranchStep,
  } from "@budibase/types"
  import { automationStore, selectedAutomation } from "@/stores/builder"
  import { admin, licensing } from "@/stores/portal"
  import { externalActions } from "./ExternalActions"
  import { TriggerStepID, ActionStepID } from "@/constants/backend/automations"
  import type { AutomationStepDefinition } from "@budibase/types"
  import { onMount } from "svelte"
  import { fly } from "svelte/transition"
  import NewPill from "@/components/common/NewPill.svelte"
  import type { BranchFlowContext, FlowBlockPath } from "@/types/automations"
  import ResizablePanel from "@/components/common/ResizablePanel.svelte"
  import Panel from "@/components/design/Panel.svelte"
  import { getAutomationStepIconColor } from "./AutomationStepCategories"
  import { restTemplates } from "@/stores/builder/restTemplates"
  import type { RestTemplate } from "@budibase/types"

  export let block
  export let onClose = () => {}

  const SIDE_PANEL_STORAGE_KEY = "automation-side-panel-width"

  let searchString: string = ""
  let searchRef: HTMLInputElement | undefined = undefined
  let panelContainerRef: HTMLDivElement | undefined = undefined
  let selectedIndex: number | null = null
  type NavigableItem =
    | { type: "action"; action: AutomationStepDefinition }
    | { type: "connector"; template: RestTemplate }

  let navigableItems: NavigableItem[] = []
  let actionOrderMap: Record<string, number> = {}
  let connectorOrderMap: Record<string, number> = {}
  let isSelectingAction = false
  let actionSelectionLocked = false
  type BranchPathLike = Array<{ branchIdx?: number | null }>

  $: syncAutomationsEnabled = $licensing.syncAutomationsEnabled
  $: triggerAutomationRunEnabled = $licensing.triggerAutomationRunEnabled
  let collectBlockAllowedSteps = [TriggerStepID.APP, TriggerStepID.WEBHOOK]
  let actions = Object.entries($automationStore.blockDefinitions.ACTION).filter(
    ([key, action]) =>
      key !== AutomationActionStepId.BRANCH && action.deprecated !== true
  )

  $: {
    const triggerStepId = $selectedAutomation.data?.definition.trigger.stepId
    if (triggerStepId && !collectBlockAllowedSteps.includes(triggerStepId)) {
      actions = actions.filter(
        ([key]) => key !== AutomationActionStepId.COLLECT
      )
    }
  }
  let lockedFeatures = [
    ActionStepID.COLLECT,
    ActionStepID.TRIGGER_AUTOMATION_RUN,
  ]

  $: toolbarEnd = $automationStore.actionPanelToolbarFlowEnd
  $: flowEnd =
    toolbarEnd && $selectedAutomation?.data && $selectedAutomation?.blockRefs
      ? automationStore.actions.getToolbarFlowEndInsertion(
          $selectedAutomation.data,
          $selectedAutomation.blockRefs
        )
      : null
  $: insideLoopV2 = toolbarEnd
    ? !!(
        flowEnd?.insertInsideLoopV2Children || flowEnd?.anchorRef?.isLoopV2Child
      )
    : !!block?.insertIntoLoopV2
  $: loopStepId = block?.loopStepId || block?.id
  $: loopChildInsertIndex =
    typeof block?.loopChildInsertIndex === "number"
      ? block.loopChildInsertIndex
      : undefined
  $: toolbarPath = flowEnd?.targetPath.at(-1)
  $: parentId = toolbarEnd
    ? toolbarPath && "loopStepId" in toolbarPath
      ? toolbarPath.loopStepId
      : undefined
    : loopStepId
  $: parentRef = parentId
    ? $selectedAutomation.blockRefs?.[parentId]
    : undefined
  $: transactionParent =
    insideLoopV2 &&
    $selectedAutomation.data &&
    parentRef &&
    automationStore.actions.getBlockByRef($selectedAutomation.data, parentRef)
      ?.stepId === AutomationActionStepId.TRANSACTION
  $: actions = actions.filter(([k]) => {
    if (transactionParent) {
      return (
        k === AutomationActionStepId.CREATE_ROW ||
        k === AutomationActionStepId.UPDATE_ROW
      )
    }
    return insideLoopV2
      ? ![
          AutomationActionStepId.BRANCH,
          AutomationActionStepId.COLLECT,
          AutomationActionStepId.LOOP,
          AutomationActionStepId.LOOP_V2,
          AutomationActionStepId.TRANSACTION,
        ].includes(k as AutomationActionStepId)
      : true
  })
  const resolveBranchAnchorPath = (): FlowBlockPath | undefined => {
    if (!block?.branchNode) return undefined

    const branchContext = block as BranchFlowContext
    if (branchContext.pathTo && branchContext.pathTo.length >= 2) {
      const lastHop = branchContext.pathTo[branchContext.pathTo.length - 1]
      if (
        lastHop.branchStepId === branchContext.branchStepId &&
        typeof lastHop.stepIdx === "number"
      ) {
        return branchContext.pathTo
      }
    }

    const automationData = $selectedAutomation?.data
    const branchRef =
      $selectedAutomation.blockRefs?.[branchContext.branchStepId]

    // Return fallback path if any required data is missing
    if (!automationData || !branchRef?.pathTo) {
      return branchContext.pathTo
    }

    const branchStep = automationStore.actions.getBlockByRef(
      automationData,
      branchRef
    )

    // Return fallback path if branch step is invalid
    if (!branchStep || !isBranchStep(branchStep)) {
      return branchContext.pathTo
    }

    const branchDef = branchStep.inputs?.branches?.[branchContext.branchIdx]
    if (!branchDef) {
      return branchContext.pathTo
    }

    const childSteps = branchStep.inputs?.children?.[branchDef.id] || []

    return [
      ...(branchRef.pathTo as FlowBlockPath),
      {
        branchIdx: branchContext.branchIdx,
        branchStepId: branchContext.branchStepId,
        stepIdx: childSteps.length - 1,
      },
    ]
  }

  const pathHasBranchHop = (path: BranchPathLike | undefined) => {
    return path?.some(hop => Number.isInteger(hop.branchIdx)) ?? false
  }

  $: blockRef = block?.id
    ? $selectedAutomation.blockRefs?.[block.id]
    : undefined
  $: targetPath =
    toolbarEnd && flowEnd?.targetPath?.length
      ? flowEnd.targetPath
      : blockRef?.pathTo || resolveBranchAnchorPath() || block?.pathTo || []
  $: targetPathIsInsideBranch = pathHasBranchHop(targetPath)
  $: targetIsLoopContainer = insideLoopV2 && loopStepId === block?.id

  $: lastStep = toolbarEnd
    ? flowEnd?.anchorRef?.terminating
    : blockRef?.terminating
  $: pathSteps =
    targetPath && $selectedAutomation?.data
      ? automationStore.actions.getPathSteps(
          targetPath,
          $selectedAutomation.data
        )
      : []

  $: collectBlockExists = pathSteps?.some(
    step => step.stepId === ActionStepID.COLLECT
  )

  $: disabledStates = {
    SEND_EMAIL_SMTP: {
      disabled:
        !$admin.checklist?.smtp?.checked || $admin.checklist?.smtp.fallback,
      message: "Please configure SMTP",
    },
    COLLECT: {
      disabled: !lastStep || !syncAutomationsEnabled || collectBlockExists,
      message: collectDisabledMessage(),
    },
    TRIGGER_AUTOMATION_RUN: {
      disabled: !triggerAutomationRunEnabled,
      message: "Please upgrade to a paid plan",
    },
  }

  $: checkDisabled = (idx: string) => {
    return disabledStates[idx as keyof typeof disabledStates]
  }

  $: categories = [
    {
      name: "Data",
      items: actions.filter(([k]) =>
        [
          AutomationActionStepId.CREATE_ROW,
          AutomationActionStepId.GET_ROW,
          AutomationActionStepId.UPDATE_ROW,
          AutomationActionStepId.DELETE_ROW,
          AutomationActionStepId.QUERY_ROWS,
          AutomationActionStepId.API_REQUEST,
          AutomationActionStepId.EXECUTE_QUERY,
        ].includes(k as AutomationActionStepId)
      ),
    },
    {
      name: "Flow logic",
      items: actions.filter(([k]) =>
        [
          AutomationActionStepId.FILTER,
          AutomationActionStepId.DELAY,
          AutomationActionStepId.BRANCH,
          AutomationActionStepId.TRIGGER_AUTOMATION_RUN,
          AutomationActionStepId.COLLECT,
          AutomationActionStepId.LOOP_V2,
          AutomationActionStepId.TRANSACTION,
        ].includes(k as AutomationActionStepId)
      ),
    },
    {
      name: "Code",
      items: actions.filter(([k]) =>
        [
          AutomationActionStepId.EXECUTE_BASH,
          AutomationActionStepId.EXECUTE_SCRIPT_V2,
          AutomationActionStepId.SERVER_LOG,
          AutomationActionStepId.EXTRACT_STATE,
        ].includes(k as AutomationActionStepId)
      ),
    },
    {
      name: "Email",
      items: actions.filter(([k]) =>
        [AutomationActionStepId.SEND_EMAIL_SMTP].includes(
          k as AutomationActionStepId
        )
      ),
    },
    {
      name: "AI",
      items: actions.filter(([k]) =>
        [
          AutomationActionStepId.AGENT,
          AutomationActionStepId.PROMPT_LLM,
          AutomationActionStepId.CLASSIFY_CONTENT,
          AutomationActionStepId.TRANSLATE,
          AutomationActionStepId.SUMMARISE,
          AutomationActionStepId.GENERATE_TEXT,
          AutomationActionStepId.EXTRACT_FILE_DATA,
        ].includes(k as AutomationActionStepId)
      ),
    },
    {
      name: "Apps",
      items: actions.filter(([k]) =>
        [
          AutomationActionStepId.OPENAI,
          AutomationActionStepId.zapier,
          AutomationActionStepId.n8n,
          AutomationActionStepId.integromat,
          AutomationActionStepId.discord,
          AutomationActionStepId.slack,
        ].includes(k as AutomationActionStepId)
      ),
    },
  ]

  const collectDisabledMessage = () => {
    if (collectBlockExists) {
      return "Only one Collect step allowed"
    }
    if (!lastStep) {
      return "Only available as the last step"
    }
  }

  const allActions: Record<string, AutomationStepDefinition> = {}
  actions.forEach(([k, v]) => {
    if (!v.deprecated) {
      allActions[k] = v
    }
  })

  const plugins = actions.reduce(
    (acc: Record<string, AutomationStepDefinition>, elm) => {
      const [k, v] = elm
      if (v.custom) {
        acc[k] = v
      }
      return acc
    },
    {}
  )

  const matchesSearch = (action: AutomationStepDefinition, term: string) => {
    const lowerTerm = term.trim().toLowerCase()
    if (!lowerTerm) return true
    const name = action.name?.toLowerCase() || ""
    const stepTitle = action.stepTitle?.toLowerCase() || ""
    const tagline = action.tagline?.toLowerCase() || ""
    const description = action.description?.toLowerCase() || ""
    return (
      name.includes(lowerTerm) ||
      stepTitle.includes(lowerTerm) ||
      tagline.includes(lowerTerm) ||
      description.includes(lowerTerm)
    )
  }

  $: filteredCategories = categories
    .map(category => ({
      ...category,
      items: category.items.filter(([_, action]) =>
        matchesSearch(action, searchString)
      ),
    }))
    .filter(category => category.items.length > 0)

  $: filteredPlugins = transactionParent
    ? []
    : Object.entries(plugins).filter(([_, action]) =>
        matchesSearch(action, searchString)
      )
  $: connectorTemplates = transactionParent
    ? []
    : ($restTemplates?.templates || []).filter(template => template.icon)
  $: filteredConnectorTemplates = connectorTemplates
    .filter(template => matchesTemplateSearch(template, searchString))
    .sort((a, b) => a.name.localeCompare(b.name))

  const matchesTemplateSearch = (template: RestTemplate, term: string) => {
    const lowerTerm = term.trim().toLowerCase()
    if (!lowerTerm) return true
    return (
      template.name.toLowerCase().includes(lowerTerm) ||
      (template.description || "").toLowerCase().includes(lowerTerm) ||
      template.templates?.some(
        child =>
          child.name.toLowerCase().includes(lowerTerm) ||
          (child.description || "").toLowerCase().includes(lowerTerm)
      )
    )
  }

  $: {
    const categoryActions = filteredCategories.flatMap(category =>
      category.items
        .filter(([idx]) => {
          const state = checkDisabled(idx)
          return !(state && state.disabled)
        })
        .map(([_, action]) => action)
    )
    const pluginActions = filteredPlugins.map(([_, action]) => action)
    navigableItems = [
      ...categoryActions.map(action => ({ type: "action" as const, action })),
      ...pluginActions.map(action => ({ type: "action" as const, action })),
      ...filteredConnectorTemplates.map(template => ({
        type: "connector" as const,
        template,
      })),
    ]
    actionOrderMap = navigableItems.reduce<Record<string, number>>(
      (acc, item, idx) => {
        if (item.type !== "action") {
          return acc
        }
        const { action } = item
        acc[action.stepId] = idx
        return acc
      },
      {}
    )
    connectorOrderMap = navigableItems.reduce<Record<string, number>>(
      (acc, item, idx) => {
        if (item.type !== "connector") {
          return acc
        }
        acc[item.template.id] = idx
        return acc
      },
      {}
    )

    if (!navigableItems.length) {
      selectedIndex = null
    } else if (searchString && selectedIndex == null) {
      selectedIndex = 0
    } else if (
      selectedIndex != null &&
      selectedIndex >= navigableItems.length
    ) {
      selectedIndex = 0
    }
  }

  const selectAction = async (
    action: AutomationStepDefinition,
    restTemplateId?: RestTemplate["id"]
  ) => {
    if (isSelectingAction || actionSelectionLocked) {
      return
    }

    actionSelectionLocked = true
    isSelectingAction = true
    let stepInserted = false
    try {
      const restTemplate =
        restTemplateId && action.stepId === AutomationActionStepId.API_REQUEST
          ? restTemplates.get(restTemplateId)
          : undefined
      const newBlock = automationStore.actions.constructBlock(
        BlockDefinitionTypes.ACTION,
        action.stepId,
        restTemplate
          ? { ...action, name: `${restTemplate.name} request` }
          : action
      )
      if (
        restTemplateId &&
        action.stepId === AutomationActionStepId.API_REQUEST
      ) {
        newBlock.inputs = {
          ...newBlock.inputs,
          restTemplateId,
        }
      }
      if (
        insideLoopV2 &&
        loopStepId &&
        !toolbarEnd &&
        !block?.branchNode &&
        (!targetPathIsInsideBranch || targetIsLoopContainer)
      ) {
        await automationStore.actions.addBlockToLoopChildren(
          loopStepId,
          newBlock,
          loopChildInsertIndex
        )
      } else {
        await automationStore.actions.addBlockToAutomation(newBlock, targetPath)
      }
      stepInserted = true

      // Determine presence of the block before focusing
      await automationStore.actions.selectNode(newBlock.id)
      if (
        restTemplateId &&
        action.stepId === AutomationActionStepId.API_REQUEST
      ) {
        automationStore.actions.openApiRequestTemplate(
          newBlock.id,
          restTemplateId
        )
      }

      automationStore.actions.closeActionPanel()
      onClose()
    } catch (error) {
      console.error(error)
      notifications.error("Error saving automation")
      if (!stepInserted) {
        actionSelectionLocked = false
      }
    } finally {
      isSelectingAction = false
    }
  }

  const getExternalAction = (stepId: string) => {
    return externalActions[stepId as keyof typeof externalActions]
  }

  const selectConnector = async (template: RestTemplate) => {
    const apiRequestAction = allActions[AutomationActionStepId.API_REQUEST]
    if (!apiRequestAction) {
      return
    }
    await selectAction(apiRequestAction, template.id)
  }

  const selectNavigableItem = async (item: NavigableItem) => {
    if (item.type === "action") {
      await selectAction(item.action)
      return
    }
    await selectConnector(item.template)
  }

  const handleActionKeydown = async (
    e: KeyboardEvent,
    action: AutomationStepDefinition,
    disabled = false
  ) => {
    if (disabled || isSelectingAction || actionSelectionLocked) {
      return
    }
    if (e.key === "Enter") {
      e.preventDefault()
      await selectAction(action)
    }
  }

  const handleKeyDown = async (e: KeyboardEvent) => {
    const target = e.target
    if (!(target instanceof Node) || !panelContainerRef?.contains(target)) {
      return
    }

    if (!navigableItems.length) {
      return
    }

    if (isSelectingAction || actionSelectionLocked) {
      return
    }

    if (e.key === "Tab" || e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (selectedIndex == null) {
        selectedIndex = 0
      } else {
        const direction =
          e.key === "ArrowUp" || (e.key === "Tab" && e.shiftKey) ? -1 : 1
        selectedIndex =
          (selectedIndex + direction + navigableItems.length) %
          navigableItems.length
      }
      e.preventDefault()
      e.stopPropagation()
      return
    }

    if (e.key === "Enter" && selectedIndex != null) {
      const item = navigableItems[selectedIndex]
      if (item) {
        await selectNavigableItem(item)
      }
      e.preventDefault()
      e.stopPropagation()
    }
  }

  onMount(() => {
    searchRef?.focus({ preventScroll: true })
    window.addEventListener("keydown", handleKeyDown)
    return () => {
      window.removeEventListener("keydown", handleKeyDown)
    }
  })
</script>

<!-- svelte-ignore a11y-click-events-have-key-events -->
<!-- svelte-ignore a11y-no-static-element-interactions -->
<div
  class="container"
  bind:this={panelContainerRef}
  transition:fly|local={{ x: 260, duration: 300 }}
>
  <ResizablePanel
    storageKey={SIDE_PANEL_STORAGE_KEY}
    defaultWidth={480}
    minWidth={360}
    maxWidthRatio={0.6}
    position="right"
  >
    <Panel
      title="Automation Step"
      showCloseButton
      onClickCloseButton={onClose}
      resizable
    >
      <div class="step-panel-content">
        <div class="search-container">
          <Search
            placeholder="Search"
            value={searchString}
            on:change={e => (searchString = e.detail)}
            bind:inputRef={searchRef}
          />
        </div>
        {#each filteredCategories as category, i}
          {#if i > 0}
            <div class="section-divider"></div>
          {/if}
          <Detail size="M" weight={600}>{category.name}</Detail>
          <div class="item-list">
            {#each category.items as [idx, action]}
              {@const isDisabled =
                checkDisabled(idx) && checkDisabled(idx).disabled}
              <div
                class="item"
                class:disabled={isDisabled}
                class:selected={selectedIndex === actionOrderMap[action.stepId]}
                role="button"
                tabindex={isDisabled ? -1 : 0}
                on:click={isDisabled ? null : () => selectAction(action)}
                on:mouseenter={() => (selectedIndex = null)}
                on:keydown={e => handleActionKeydown(e, action, isDisabled)}
              >
                <div class="item-body">
                  {#if !action.internal && getExternalAction(action.stepId)?.icon}
                    <img
                      width={17.5}
                      height={17.5}
                      src={getExternalAction(action.stepId)?.icon}
                      alt={getExternalAction(action.stepId)?.name}
                      class="external-icon"
                    />
                  {:else}
                    <div
                      class="icon-container"
                      style:--automation-step-icon-color={getAutomationStepIconColor(
                        action.stepId
                      )}
                    >
                      <Icon
                        name={action.icon}
                        size="M"
                        color="var(--spectrum-global-color-gray-900)"
                      />
                    </div>
                  {/if}
                  <Body
                    size="S"
                    weight="500"
                    color="var(--spectrum-global-color-gray-900)"
                  >
                    {action.internal === false
                      ? action.stepTitle ||
                        idx.charAt(0).toUpperCase() + idx.slice(1)
                      : action.name}
                  </Body>
                  {#if isDisabled && !syncAutomationsEnabled && !triggerAutomationRunEnabled && lockedFeatures.includes(action.stepId)}
                    <div class="tag-color">
                      <Tags>
                        <Tag icon="lock" emphasized>Premium</Tag>
                      </Tags>
                    </div>
                  {:else if isDisabled}
                    <Icon
                      name="question"
                      tooltip={checkDisabled(idx).message}
                    />
                  {:else if action.new}
                    <NewPill />
                  {/if}
                </div>
              </div>
            {/each}
          </div>
        {/each}
        {#if filteredPlugins.length}
          <div class="section-divider"></div>
          <div class="section-header">
            <Detail size="M" weight={700}>Plugins</Detail>
          </div>
          <div class="item-list">
            {#each filteredPlugins as [_, action]}
              <div
                class="item"
                class:selected={selectedIndex === actionOrderMap[action.stepId]}
                role="button"
                tabindex={0}
                on:click={() => selectAction(action)}
                on:mouseenter={() => (selectedIndex = null)}
                on:keydown={e => handleActionKeydown(e, action)}
              >
                <div class="item-body">
                  <div
                    class="icon-container"
                    style:--automation-step-icon-color={getAutomationStepIconColor(
                      action.stepId
                    )}
                  >
                    <Icon
                      name={action.icon}
                      size="M"
                      color="var(--spectrum-global-color-gray-900)"
                    />
                  </div>
                  <div class="item-label">
                    <Body
                      size="S"
                      weight="500"
                      color="var(--spectrum-global-color-gray-900)"
                      >{action.name}</Body
                    >
                  </div>
                </div>
              </div>
            {/each}
          </div>
        {/if}
        {#if filteredConnectorTemplates.length}
          <div class="section-divider"></div>
          <div class="section-header">
            <Detail size="M" weight={700}>Connectors</Detail>
          </div>
          <div class="item-list">
            {#each filteredConnectorTemplates as template (template.id)}
              <div
                class="item"
                class:selected={selectedIndex ===
                  connectorOrderMap[template.id]}
                role="button"
                tabindex={0}
                on:click={() => selectConnector(template)}
                on:mouseenter={() => (selectedIndex = null)}
                on:keydown={e => {
                  if (
                    e.key === "Enter" &&
                    !isSelectingAction &&
                    !actionSelectionLocked
                  ) {
                    e.preventDefault()
                    selectConnector(template)
                  }
                }}
              >
                <div class="item-body">
                  <img
                    width={18}
                    height={18}
                    src={template.icon}
                    alt={template.name}
                    class="external-icon"
                  />
                  <Body
                    size="S"
                    weight="500"
                    color="var(--spectrum-global-color-gray-900)"
                  >
                    {template.name}
                  </Body>
                </div>
              </div>
            {/each}
          </div>
        {/if}
      </div>
    </Panel>
  </ResizablePanel>
</div>

<style>
  .container {
    position: relative;
    z-index: 99;
    height: 100%;
    display: flex;
    flex-direction: row;
    align-items: stretch;
  }

  .step-panel-content {
    flex: 1 1 auto;
    overflow-y: auto;
    padding: 10px 15px 10px 15px;
    display: flex;
    flex-direction: column;
    gap: 0;
  }
  .search-container {
    margin-bottom: var(--spacing-xl);
  }
  .section-header,
  .step-panel-content :global(.spectrum-Detail) {
    margin-bottom: var(--spacing-s);
    color: var(--spectrum-global-color-gray-700) !important;
  }
  .section-divider {
    border-top: 0.5px solid var(--spectrum-global-color-gray-200);
    background: var(--spectrum-global-color-gray-200);
    margin: 18px 0 10px 0;
    width: 100%;
  }
  .item-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .item {
    border-radius: 8px;
    padding: var(--spacing-s) var(--spacing-m);
    margin-bottom: 0px;
    transition:
      box-shadow 0.2s,
      background 0.2s;
    border: 0.5px solid var(--spectrum-global-color-gray-300);
    background: var(--spectrum-alias-background-color-secondary);
    display: flex;
    align-items: center;
    box-sizing: border-box;
    cursor: pointer;
  }
  .icon-container {
    background-color: var(--automation-step-icon-color);
    border: 0.5px solid var(--automation-step-icon-color);
    padding: 4px;
    border-radius: 8px;
  }
  .item:not(.disabled):hover,
  .item.selected {
    border-color: var(--spectrum-global-color-blue-400);
  }
  .item:not(.disabled):hover {
    background: var(--spectrum-global-color-gray-200);
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.06);
  }
  .item.disabled {
    opacity: 0.5;
    filter: grayscale(0.5);
    cursor: not-allowed;
  }
  .item-body {
    display: flex;
    align-items: center;
    gap: var(--spacing-m);
    width: 100%;
  }
  .external-icon {
    width: 28px;
    height: 28px;
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--spectrum-global-color-gray-100);
    border: 0.5px solid var(--spectrum-global-color-gray-200);
    padding: 4px;
    border-radius: 8px;
  }
  .item-label {
    font-size: 15px;
    font-weight: 400;
    flex: 1 1 auto;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    color: var(--spectrum-global-color-gray-900) !important;
  }
  .tag-color :global(.spectrum-Tags-item) {
    background: var(--spectrum-global-color-gray-300);
  }
</style>
