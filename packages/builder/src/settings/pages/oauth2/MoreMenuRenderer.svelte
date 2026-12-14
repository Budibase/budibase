<script lang="ts">
  import { oauth2 } from "@/stores/builder"
  import {
    ActionMenu,
    Icon,
    MenuItem,
    Modal,
    notifications,
  } from "@budibase/bbui"
  import type { OAuth2Config } from "@/types"
  import OAuth2ConfigModalContent from "./OAuth2ConfigModalContent.svelte"
  import { confirm } from "@/helpers"

  interface Props {
    row: OAuth2Config
  }

  let { row }: Props = $props()

  let modal = $state<Modal>()

  async function onDelete() {
    await confirm({
      title: "Confirm Deletion",
      body: `Deleting "${row.name}" cannot be undone. Are you sure?`,
      okText: "Delete Configuration",
      warning: true,
      onConfirm: async () => {
        try {
          await oauth2.delete(row._id, row._rev)
          notifications.success(`Config '${row.name}' deleted successfully`)
        } catch (e) {
          let message = "Error deleting config"
          // API errors are plain objects with a message, not Error instances
          if (typeof e === "object" && e && "message" in e && e.message) {
            message += ` - ${e.message}`
          }
          notifications.error(message)
        }
      },
    })
  }
</script>

<ActionMenu align="right">
  <div slot="control" class="control icon">
    <Icon size="S" hoverable name="dots-three" />
  </div>
  <MenuItem on:click={() => modal?.show()} icon="pencil">Edit</MenuItem>
  <MenuItem on:click={onDelete} icon="trash">Delete</MenuItem>
</ActionMenu>

<Modal bind:this={modal}>
  <OAuth2ConfigModalContent config={{ ...row }} />
</Modal>
