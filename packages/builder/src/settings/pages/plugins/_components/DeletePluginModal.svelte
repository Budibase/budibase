<script lang="ts">
  import { Body, ModalContent, notifications } from "@budibase/bbui"
  import { plugins } from "@/stores/portal"
  import { errorField } from "../errors"
  import type { PluginTableRow } from "../types"

  interface Props {
    plugin: PluginTableRow
    ondeleted?: () => void
  }

  let { plugin, ondeleted }: Props = $props()

  const usedInApps = $derived(plugin?.usedInApps || [])
  const isUsedInApps = $derived(usedInApps.length > 0)

  async function deletePlugin() {
    try {
      const name = plugin.name
      if (!plugin._id) {
        throw new Error("Plugin ID missing")
      }
      await plugins.deletePlugin(plugin._id)
      notifications.success(`Plugin ${name} deleted successfully`)
      ondeleted?.()
    } catch (error) {
      const msg = errorField(error) ?? JSON.stringify(error)
      notifications.error(`Error deleting plugin: ${msg}`)
    }
  }
</script>

<ModalContent
  warning
  onConfirm={deletePlugin}
  title="Delete Plugin"
  confirmText="Delete plugin"
  cancelText="Cancel"
  showCloseIcon={false}
  disabled={false}
>
  <Body>
    Are you sure you want to delete <strong>{plugin?.name}</strong>?
    {#if isUsedInApps}
      <div>
        This plugin is currently used in {usedInApps.length} app{usedInApps.length ===
        1
          ? ""
          : "s"}:
        <ul>
          {#each usedInApps as appName}
            <li>{appName}</li>
          {/each}
        </ul>
      </div>
    {/if}
  </Body>
</ModalContent>
