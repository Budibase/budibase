<script lang="ts">
  import { untrack } from "svelte"
  import { SvelteSet } from "svelte/reactivity"
  import { getErrorMessage } from "@/helpers/errors"
  import { API } from "@/api"
  import { TableNames } from "@/constants"
  import {
    workspaceStore,
    automationStore,
    datasources,
    queries,
    rowActions,
    tables,
    workspaceAppStore,
  } from "@/stores/builder"
  import { workspacesStore } from "@/stores/portal"
  import {
    Checkbox,
    Modal,
    ModalContent,
    notifications,
    Select,
  } from "@budibase/bbui"
  import type {
    AnyDocument,
    ResourceDependenciesResponse,
  } from "@budibase/types"
  import {
    INTERNAL_TABLE_SOURCE_ID,
    ResourceType,
    TableSourceType,
  } from "@budibase/types"

  let modal: Modal
  let isOpen = $state(false)
  let toWorkspaceId = $state<string>()
  let copyRows = $state(false)
  const selectedIds = new SvelteSet<string>()
  let info = $state.raw<ResourceDependenciesResponse>()

  export const show = () => {
    toWorkspaceId = undefined
    copyRows = false
    selectedIds.clear()
    info = undefined
    isOpen = true
    modal.show()
  }

  interface DataType {
    _id: string
    name: string
  }

  const otherWorkspaces = $derived(
    $workspacesStore.apps
      .filter(a => a.devId !== $workspaceStore.appId)
      .sort((a, b) => a.name.localeCompare(b.name))
  )

  async function onConfirm() {
    if (!toWorkspaceId || !info) return
    try {
      await API.resource.duplicateResourceToWorkspace({
        resources: [...resourcesToBeCopied],
        toWorkspace: toWorkspaceId,
        copyRows,
      })
      notifications.success("Resources copied successfully")
      isOpen = false
      modal.hide()
    } catch (error) {
      notifications.error(getErrorMessage(error))
    }
  }

  const mapToDataType = (d: AnyDocument): DataType => ({
    _id: d._id!,
    name: d.name,
  })

  const sortResources = (resources: DataType[]) =>
    [...resources].sort((a, b) =>
      a.name.toLocaleLowerCase().localeCompare(b.name.toLowerCase())
    )

  $effect(() => {
    const list = $tables.list
    untrack(() => list.forEach(t => rowActions.refreshRowActions(t._id!)))
  })

  const resourceTypesToDisplay = $derived({
    [ResourceType.TABLE]: {
      displayName: "Tables",
      data: $tables.list
        .filter(
          t =>
            t.sourceType === TableSourceType.INTERNAL &&
            t._id !== TableNames.USERS
        )
        .map(mapToDataType),
    },
    [ResourceType.WORKSPACE_APP]: {
      displayName: "Apps",
      data: $workspaceAppStore.workspaceApps.map(mapToDataType),
    },
    [ResourceType.AUTOMATION]: {
      displayName: "Automations",
      data: $automationStore.automations.map(mapToDataType),
    },
    [ResourceType.DATASOURCE]: {
      displayName: "Datasources",
      data: $datasources.list
        .filter(d => d._id !== INTERNAL_TABLE_SOURCE_ID)
        .map(mapToDataType),
    },
    [ResourceType.QUERY]: {
      displayName: "Queries",
      data: $queries.list.map(mapToDataType),
    },
    [ResourceType.ROW_ACTION]: {
      displayName: "Row actions",
      data: [],
    },
    [ResourceType.SCREEN]: {
      displayName: "Screens",
      data: [],
    },
  })

  $effect(() => {
    if (!isOpen) return
    let cancelled = false
    const loadResources = async () => {
      try {
        const result = await API.resource.getResourcesInfo()
        if (!cancelled) info = result
      } catch (error) {
        if (!cancelled) notifications.error(getErrorMessage(error))
      }
    }
    untrack(loadResources)
    return () => {
      cancelled = true
    }
  })

  const resourcesToBeCopied = $derived.by(() => {
    const ids = new Set(selectedIds)
    for (const id of selectedIds) {
      for (const dependency of info?.resources[id]?.dependencies ?? []) {
        ids.add(dependency.id)
      }
    }
    return ids
  })

  const visibleIds = $derived(
    new Set(
      Object.values(resourceTypesToDisplay).flatMap(group =>
        group.data.map(item => item._id)
      )
    )
  )
  const count = $derived(
    [...resourcesToBeCopied].filter(id => visibleIds.has(id)).length
  )
  const disabled = $derived(!info || !count || !toWorkspaceId)
  const confirmText = $derived(count ? `Copy ${count} resources` : "Copy")
</script>

<Modal
  bind:this={modal}
  on:hide={() => {
    isOpen = false
  }}
>
  <ModalContent {onConfirm} size="L" {disabled} {confirmText}>
    <div class="copy-resources-title">Copy resources between workspaces</div>
    <div class="copy-resources-subtitle">
      Select resources from this workspace
    </div>
    {#each Object.entries(resourceTypesToDisplay) as [type, { displayName, data }]}
      {#if data.length}
        <div class="resource-section">
          <p class="resource-title">{displayName}</p>
          <div class="resource-list">
            {#each sortResources(data) as resource}
              {@const selected = resourcesToBeCopied.has(resource._id)}
              {@const automatic = selected && !selectedIds.has(resource._id)}
              <div class="resource-item">
                <Checkbox
                  value={selected}
                  on:change={({ detail }) => {
                    if (detail) selectedIds.add(resource._id)
                    else selectedIds.delete(resource._id)
                  }}
                  text={resource.name}
                  disabled={automatic}
                />
                {#if automatic}
                  <span class="resource-note">Included automatically</span>
                {/if}
              </div>
            {/each}
          </div>
          {#if type === ResourceType.TABLE}
            <div class="copy-data-section">
              <p class="copy-data-warning">
                By default only the table schemas are copied. To include row
                data, select the box below - but note that copying large
                attachments and relationship data can be complex and sometimes
                not reliable.
              </p>
              <Checkbox bind:value={copyRows} text="Copy row data" />
            </div>
          {/if}
        </div>
      {/if}
    {/each}

    <p class="workspace-selection-label">Select the destination workspace:</p>
    <Select
      bind:value={toWorkspaceId}
      options={otherWorkspaces}
      getOptionLabel={w => w.name.trim()}
      getOptionValue={w => w.devId}
      getOptionIcon={() => undefined}
    />
  </ModalContent>
</Modal>

<style>
  .workspace-selection-label {
    margin-bottom: -0.5rem;
  }

  .copy-resources-title {
    font-size: var(--font-size-xl);
    font-weight: 600;
  }

  .copy-resources-subtitle {
    font-size: var(--font-size-l);
  }

  .copy-data-section {
    padding: var(--spacing-l);
    border-radius: var(--border-radius-s);
    background: var(--spectrum-global-color-gray-200);
  }

  .copy-data-warning {
    margin: var(--spacing-xs) 0 0;
    line-height: 1.4;
  }

  .resource-title {
    margin: 0 0 var(--spacing-s);
    font-size: var(--font-size-l);
  }

  .resource-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  .resource-note {
    margin-left: var(--spacing-s);
  }
</style>
