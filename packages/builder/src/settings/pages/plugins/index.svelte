<script lang="ts">
  import {
    Layout,
    Button,
    Select,
    Modal,
    Table,
    ActionButton,
    Icon,
    TooltipPosition,
    Banner,
    notifications,
  } from "@budibase/bbui"
  import { onMount, untrack } from "svelte"
  import { admin } from "@/stores/portal/admin"
  import { workspacesStore } from "@/stores/portal/workspaces"
  import { plugins } from "@/stores/portal/plugins"
  import AddPluginModal from "./_components/AddPluginModal.svelte"
  import PluginNameRenderer from "./_components/PluginNameRenderer.svelte"
  import EditPluginRenderer from "./_components/EditPluginRenderer.svelte"
  import RouteActions from "@/settings/components/RouteActions.svelte"
  import UsedInWorkspacesRenderer from "./_components/UsedInWorkspacesRenderer.svelte"
  import ConfirmDialog from "@/components/common/ConfirmDialog.svelte"
  import type { StoreWorkspace } from "@/types"
  import { errorField } from "./errors"
  import type { PluginTableRow } from "./types"

  const schema = {
    name: {
      width: "2fr",
      minWidth: "200px",
      preventSelectRow: true,
    },
    version: {
      width: "1fr",
      preventSelectRow: true,
    },
    "schema.type": {
      width: "1fr",
      displayName: "Type",
      capitalise: true,
      minWidth: "120px",
      preventSelectRow: true,
    },
    usedInAppsLabel: {
      width: "1.5fr",
      displayName: "Used in apps",
      minWidth: "180px",
      sortable: false,
      preventSelectRow: true,
    },
    edit: {
      width: "auto",
      displayName: "",
      sortable: false,
      preventSelectRow: true,
    },
  }
  const customRenderers = [
    { column: "name", component: PluginNameRenderer },
    { column: "usedInAppsLabel", component: UsedInWorkspacesRenderer },
    { column: "edit", component: EditPluginRenderer },
  ]

  let modal = $state<Modal>()
  let bulkDeleteDialog = $state<ConfirmDialog>()
  let filter = $state("all")
  // The table matches selected rows by _id, so the rows don't need to be deep state
  let selectedRows = $state.raw<PluginTableRow[]>([])
  let deletingPlugins = $state(false)
  const filterOptions = [
    { label: "All plugins", value: "all" },
    { label: "Components", value: "component" },
  ]

  const pluginUpdates = plugins.updates
  let applyingUpdates = $state(false)

  // Set once when the page opens
  if (!$admin.cloud) {
    filterOptions.push({ label: "Datasources", value: "datasource" })
    filterOptions.push({ label: "Automation", value: "automation" })
  }

  const buildPluginUsageMap = (
    workspaces: StoreWorkspace[]
  ): Map<string, string[]> => {
    const usage = new Map<string, Set<string>>()
    for (const workspace of workspaces || []) {
      if (!workspace?.name || !Array.isArray(workspace.usedPlugins)) {
        continue
      }
      for (const plugin of workspace.usedPlugins) {
        if (!plugin?._id) {
          continue
        }
        if (!usage.has(plugin._id)) {
          usage.set(plugin._id, new Set())
        }
        usage.get(plugin._id)?.add(workspace.name)
      }
    }

    const usageMap = new Map<string, string[]>()
    for (const [pluginId, workspaceNames] of usage.entries()) {
      usageMap.set(
        pluginId,
        [...workspaceNames].sort((a, b) => a.localeCompare(b))
      )
    }
    return usageMap
  }

  const pluginUsageById = $derived(buildPluginUsageMap($workspacesStore.apps))

  const enrichedPlugins: PluginTableRow[] = $derived(
    ($plugins || []).map(plugin => {
      const usedInApps = plugin._id ? pluginUsageById.get(plugin._id) || [] : []
      return {
        ...plugin,
        usedInApps,
        usedInAppsLabel: usedInApps.length
          ? `${usedInApps.length} app${usedInApps.length === 1 ? "" : "s"}`
          : "Not used",
      }
    })
  )

  const filteredPlugins = $derived(
    enrichedPlugins.filter(
      plugin => filter === "all" || plugin.schema.type === filter
    )
  )

  // The selection holds rows as they were when ticked. Swap in each selected
  // plugin's current row, and drop plugins that have gone (for example deleted
  // from their details), keeping the order they were selected in. Bulk delete
  // manages the selection itself while it runs
  $effect.pre(() => {
    if (deletingPlugins) {
      return
    }
    const current = new Map(enrichedPlugins.map(row => [row._id, row]))
    untrack(() => {
      const next = selectedRows.flatMap(row => current.get(row._id) ?? [])
      if (
        next.length !== selectedRows.length ||
        next.some((row, i) => row !== selectedRows[i])
      ) {
        selectedRows = next
      }
    })
  })

  onMount(async () => {
    await Promise.all([plugins.load(), workspacesStore.load()])
    try {
      await plugins.checkUpdates()
    } catch (err) {
      const message = errorField(err)
      notifications.error(
        message
          ? `Failed to check plugin updates: ${message}`
          : "Failed to check plugin updates"
      )
    }
  })

  async function bulkDeletePlugins() {
    if (deletingPlugins || selectedRows.length === 0) {
      return
    }
    deletingPlugins = true
    const pluginsToDelete = [...selectedRows]
    try {
      const deletionResults = await Promise.allSettled(
        pluginsToDelete.map(async plugin => {
          if (!plugin._id) {
            throw new Error("Plugin ID missing")
          }
          await plugins.deletePlugin(plugin._id, { refresh: false })
          return plugin._id
        })
      )
      await plugins.refresh()

      const deletedPluginIds = new Set<string>()
      const failedPluginIds = new Set<string>()
      const failedMessages: string[] = []
      for (let index = 0; index < deletionResults.length; index++) {
        const result = deletionResults[index]
        const plugin = pluginsToDelete[index]
        if (!plugin?._id) {
          continue
        }
        if (result.status === "fulfilled") {
          deletedPluginIds.add(result.value)
          continue
        }
        failedPluginIds.add(plugin._id)
        const reason =
          errorField(result.reason) ||
          errorField(result.reason, "error") ||
          JSON.stringify(result.reason)
        failedMessages.push(`${plugin.name}: ${reason}`)
      }

      if (deletedPluginIds.size > 0) {
        notifications.success(
          deletedPluginIds.size === 1
            ? "Deleted 1 plugin"
            : `Deleted ${deletedPluginIds.size} plugins`
        )
      }
      if (failedMessages.length > 0) {
        notifications.error(
          `Failed to delete plugins:\n${failedMessages.join("\n")}`
        )
      }

      selectedRows = selectedRows.filter(
        row => row._id && failedPluginIds.has(row._id)
      )
    } finally {
      deletingPlugins = false
    }
  }

  async function applyAllUpdates() {
    if (applyingUpdates) {
      return
    }
    applyingUpdates = true
    try {
      const response = await plugins.applyUpdates()
      if (response.updated.length) {
        const count = response.updated.length
        notifications.success(
          count === 1
            ? `Updated ${response.updated[0].name} to ${response.updated[0].updatedVersion}`
            : `Updated ${count} plugins`
        )
      }
      if (response.failed.length) {
        const messages = response.failed
          .map(item => `${item.name}: ${item.error}`)
          .join("\n")
        notifications.error(`Failed to update plugins:\n${messages}`)
      }
    } catch (err) {
      const message = errorField(err)
      notifications.error(
        message
          ? `Failed to update plugins: ${message}`
          : "Failed to update plugins"
      )
    } finally {
      applyingUpdates = false
    }
  }
</script>

<div class="plugins-page">
  {#if $pluginUpdates.length}
    <Banner type="info" showCloseButton={false}>
      <div class="updates-banner">
        <div class="updates-text">
          <span>
            {#if $pluginUpdates.length === 1}
              1 plugin update available
            {:else}
              {$pluginUpdates.length} plugin updates available
            {/if}
          </span>
          <span class="updates-note">
            Only Svelte 5 compatible plugins can be auto-updated
          </span>
        </div>
        <Button
          secondary
          size="S"
          on:click={applyAllUpdates}
          disabled={applyingUpdates}
        >
          {applyingUpdates ? "Updating..." : "Update all"}
        </Button>
      </div>
    </Banner>
  {/if}
  <Layout noPadding gap="S">
    <RouteActions>
      <div class="controls">
        <ActionButton
          size="M"
          quiet
          on:click={() =>
            window
              ?.open("https://github.com/Budibase/plugins", "_blank")
              ?.focus()}
        >
          <Icon
            name={"github-logo"}
            size="M"
            weight="fill"
            tooltip={"Github repo"}
            tooltipPosition={TooltipPosition.Top}
          />
        </ActionButton>
        {#if $plugins?.length}
          <div class="filters">
            <div class="select">
              <Select
                bind:value={filter}
                placeholder={undefined}
                options={filterOptions}
                autoWidth
              />
            </div>
          </div>
        {/if}
        <div class="actions">
          {#if selectedRows.length}
            <Button
              size="M"
              warning
              on:click={() => bulkDeleteDialog?.show()}
              disabled={deletingPlugins}
            >
              Delete selected ({selectedRows.length})
            </Button>
          {/if}
          <Button size="M" on:click={() => modal?.show()} cta>Add plugin</Button
          >
        </div>
      </div>
    </RouteActions>

    {#if $plugins?.length}
      <Table
        {schema}
        data={filteredPlugins}
        allowEditColumns={false}
        allowEditRows={false}
        allowSelectRows={true}
        allowClickRows={false}
        {customRenderers}
        bind:selectedRows
      />
    {/if}
  </Layout>
</div>

<Modal bind:this={modal}>
  <AddPluginModal />
</Modal>

<ConfirmDialog
  bind:this={bulkDeleteDialog}
  title="Delete selected plugins"
  okText={deletingPlugins ? "Deleting..." : "Delete plugins"}
  onOk={bulkDeletePlugins}
  disabled={deletingPlugins}
>
  Are you sure you want to delete {selectedRows.length} selected plugin{selectedRows.length ===
  1
    ? ""
    : "s"}?
  {#if selectedRows.some(row => row.usedInApps?.length)}
    <div class="usage-warning">
      The following plugins are currently used in apps:
      <ul>
        {#each selectedRows.filter(row => row.usedInApps?.length) as row}
          <li>
            <strong>{row.name}</strong> — {row.usedInApps.join(", ")}
          </li>
        {/each}
      </ul>
    </div>
  {/if}
</ConfirmDialog>

<style>
  .plugins-page {
    display: grid;
    grid-template-columns: 1fr;
    position: relative;
    gap: var(--spectrum-alias-grid-gutter-xsmall);
  }
  .filters {
    display: flex;
    gap: var(--spacing-xl);
  }
  .controls {
    display: flex;
    gap: var(--spacing-xl);
    justify-content: space-between;
    flex-wrap: wrap;
    align-items: center;
  }
  .actions {
    display: flex;
    align-items: center;
    gap: var(--spacing-s);
  }

  @media (max-width: 640px) {
    .filters {
      display: grid;
      grid-template-columns: 1fr 1fr;
    }
    .actions {
      width: 100%;
      justify-content: flex-end;
    }
  }
  .usage-warning {
    margin-top: var(--spacing-m);
  }
  .usage-warning ul {
    margin: var(--spacing-xs) 0 0 0;
    padding-left: var(--spacing-l);
  }
  .updates-banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--spacing-m);
    flex-wrap: wrap;
  }
  .updates-text {
    display: flex;
    flex-direction: column;
    gap: var(--spacing-xs);
  }
  .updates-note {
    font-size: var(--font-size-xs);
    opacity: 0.8;
  }
</style>
