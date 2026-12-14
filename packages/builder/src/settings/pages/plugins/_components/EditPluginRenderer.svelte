<script lang="ts">
  import { ActionButton, Modal, notifications } from "@budibase/bbui"
  import EditPluginModal from "./EditPluginModal.svelte"
  import { plugins } from "@/stores/portal/plugins"
  import { errorField } from "../errors"
  import type { PluginTableRow } from "../types"

  interface Props {
    row: PluginTableRow
  }

  let { row }: Props = $props()

  let editPluginModal = $state<Modal>()
  let updating = $state(false)

  const pluginUpdates = plugins.updates

  const updateInfo = $derived($pluginUpdates.find(u => u.pluginId === row._id))

  async function updatePlugin() {
    // The button only shows when there's an update for this row
    if (updating || !updateInfo) return
    updating = true
    try {
      const response = await plugins.applyUpdates({
        pluginIds: [updateInfo.pluginId],
      })
      if (response.updated.length) {
        const result = response.updated[0]
        notifications.success(
          `Updated ${result.name} to ${result.updatedVersion}`
        )
      }
      if (response.failed.length) {
        notifications.error(`Failed to update: ${response.failed[0].error}`)
      }
    } catch (err) {
      const message = errorField(err)
      notifications.error(
        message ? `Update failed: ${message}` : "Update failed"
      )
    } finally {
      updating = false
    }
  }
</script>

<div class="actions">
  {#if updateInfo}
    <ActionButton size="S" on:click={updatePlugin} disabled={updating}>
      {updating ? "Updating..." : "Update"}
    </ActionButton>
  {/if}
  <ActionButton size="S" on:click={() => editPluginModal?.show()}>
    Edit
  </ActionButton>
</div>

<Modal bind:this={editPluginModal}>
  <EditPluginModal plugin={row} />
</Modal>

<style>
  .actions {
    display: flex;
    gap: var(--spacing-s);
  }
</style>
