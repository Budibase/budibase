<script lang="ts">
  import { Handle, Position, NodeToolbar } from "@xyflow/svelte"
  import { getContext } from "svelte"
  import type { Writable } from "svelte/store"
  import { ActionButton, Icon } from "@budibase/bbui"
  import { automationStore, selectedAutomation } from "@/stores/builder"
  import { AutomationActionStepId } from "@budibase/types"
  import type { LoopV2NodeData } from "@/types/automations"
  import FlowItemStatus from "../../FlowItemStatus.svelte"

  export let data: LoopV2NodeData
  $: block = data.block
  $: selected = $automationStore.selectedNodeId === block?.id
  $: transaction = block?.stepId === AutomationActionStepId.TRANSACTION
  $: loopChildCount = Array.isArray(block?.inputs?.children)
    ? block.inputs.children.length
    : 0
  $: viewMode = $automationStore.viewMode
  $: handleTop = `${data.handleY}px`
  const focusNodeRequest =
    getContext<Writable<{ nodeId: string; ensureVisible?: boolean } | null>>(
      "focusNodeRequest"
    )

  const addStep = () => {
    // Provide a marker so the side panel knows we're inserting inside the loop subflow
    automationStore.actions.openActionPanel({
      id: block.id,
      pathTo: $selectedAutomation?.blockRefs?.[block.id]?.pathTo,
      insertIntoLoopV2: true,
      loopStepId: block.id,
      loopChildInsertIndex: loopChildCount,
    })
  }

  const selectNode = async () => {
    if (block?.id) {
      await automationStore.actions.selectNode(block.id)
      focusNodeRequest.set({ nodeId: block.id, ensureVisible: true })
    }
  }
</script>

<Handle
  isConnectable={false}
  class="custom-handle"
  type="target"
  position={Position.Left}
  style={`top: ${handleTop};`}
/>

<Handle
  isConnectable={false}
  class="custom-handle"
  type="source"
  position={Position.Right}
/>

<!-- svelte-ignore a11y-click-events-have-key-events -->
<!-- svelte-ignore a11y-no-static-element-interactions -->
<div class="loop-wrapper">
  <div class="loop-status">
    <FlowItemStatus {block} branch={undefined} hideStatus={false} {viewMode} />
  </div>
  <div
    on:click|stopPropagation={selectNode}
    class="loop-container"
    class:selected
  >
    <div class="loop-header">
      <div class="loop-icon-wrapper">
        <Icon name={transaction ? "Table" : "Reuse"} size="S" />
      </div>
      <span class="loop-label">{transaction ? "Transaction" : "Loop"}</span>
    </div>

    <NodeToolbar isVisible={loopChildCount === 0} position={Position.Top}>
      <ActionButton icon="plus-circle" on:click={addStep}>Add step</ActionButton
      >
    </NodeToolbar>
  </div>
</div>

<style>
  .loop-wrapper {
    width: 100%;
    height: 100%;
    position: relative;
  }

  .loop-status {
    pointer-events: none;
    width: 100%;
    position: absolute;
    top: -35px;
    left: 0;
    z-index: 10;
  }

  .loop-container {
    width: 100%;
    height: 100%;
    position: relative;
    display: flex;
    flex-direction: column;
  }

  .loop-container.selected {
    border-color: var(--spectrum-global-color-blue-700);
    transition: border 130ms ease-out;
  }

  .loop-header {
    position: absolute;
    top: 12px;
    left: 50%;
    transform: translateX(-50%);
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 4px 10px;
    background: rgba(255, 255, 255, 0.55);
    backdrop-filter: blur(4px);
    border: 1px solid var(--spectrum-global-color-gray-300);
    border-radius: 16px;
    z-index: 10;
  }

  .loop-icon-wrapper {
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--spectrum-global-color-gray-700);
  }

  .loop-label {
    font-size: 12px;
    font-weight: 500;
    color: var(--spectrum-global-color-gray-800);
    letter-spacing: 0.2px;
  }

  :global(.spectrum--dark) .loop-header,
  :global(.spectrum--darkest) .loop-header,
  :global(.spectrum--midnight) .loop-header,
  :global(.spectrum--nord) .loop-header {
    background: rgba(255, 255, 255, 0.03);
    border-color: rgba(255, 255, 255, 0.08);
  }

  :global(.spectrum--dark) .loop-icon-wrapper,
  :global(.spectrum--darkest) .loop-icon-wrapper,
  :global(.spectrum--midnight) .loop-icon-wrapper,
  :global(.spectrum--nord) .loop-icon-wrapper {
    color: rgba(255, 255, 255, 0.5);
  }

  :global(.spectrum--dark) .loop-label,
  :global(.spectrum--darkest) .loop-label,
  :global(.spectrum--midnight) .loop-label,
  :global(.spectrum--nord) .loop-label {
    color: rgba(255, 255, 255, 0.6);
  }

  :global(.svelte-flow__node-loop-subflow-node) {
    background: rgba(255, 255, 255, 0.45) !important;
    border: 1.5px solid var(--spectrum-global-color-gray-300) !important;
    border-radius: 16px !important;
    transition: all 0.2s ease !important;
  }

  :global(.spectrum--dark) :global(.svelte-flow__node-loop-subflow-node),
  :global(.spectrum--darkest) :global(.svelte-flow__node-loop-subflow-node),
  :global(.spectrum--midnight) :global(.svelte-flow__node-loop-subflow-node),
  :global(.spectrum--nord) :global(.svelte-flow__node-loop-subflow-node) {
    background: rgba(255, 255, 255, 0.01) !important;
    border-color: rgba(255, 255, 255, 0.1) !important;
  }

  :global(.svelte-flow__node-loop-subflow-node:has(.loop-container.selected)) {
    border-color: var(--spectrum-global-color-blue-700) !important;
  }

  :global(.svelte-flow__node-loop-subflow-node:hover) {
    border-color: var(--spectrum-global-color-gray-400) !important;
    background: rgba(255, 255, 255, 0.6) !important;
  }

  :global(.spectrum--dark) :global(.svelte-flow__node-loop-subflow-node:hover),
  :global(.spectrum--darkest)
    :global(.svelte-flow__node-loop-subflow-node:hover),
  :global(.spectrum--midnight)
    :global(.svelte-flow__node-loop-subflow-node:hover),
  :global(.spectrum--nord) :global(.svelte-flow__node-loop-subflow-node:hover) {
    border-color: rgba(255, 255, 255, 0.15) !important;
    background: rgba(255, 255, 255, 0.02) !important;
  }

  :global(.svelte-flow__node-loop-subflow-node::before) {
    border-radius: 14px;
    padding: 1px;
    background: linear-gradient(
      135deg,
      rgba(255, 255, 255, 0.04),
      rgba(255, 255, 255, 0.02)
    );
    pointer-events: none;
    opacity: 0.3;
  }
</style>
