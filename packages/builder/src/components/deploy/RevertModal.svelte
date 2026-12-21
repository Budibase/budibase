<script lang="ts">
  import { Input, Modal, notifications, ModalContent } from "@budibase/bbui"
  import { workspaceStore, initialise } from "@/stores/builder"
  import { API } from "@/api"
  import { getErrorMessage } from "@/helpers/errors"

  interface Props {
    onComplete?: () => void
  }

  let { onComplete = () => {} }: Props = $props()

  let revertModal: Modal
  let appName = $state<string>()
  const appId = $derived($workspaceStore.appId)

  const revert = async () => {
    try {
      await API.revertAppChanges(appId)

      // Reset frontend state after revert
      const applicationPkg = await API.fetchAppPackage(appId)
      await initialise(applicationPkg)
      notifications.info("Changes reverted successfully")
      onComplete()
    } catch (error) {
      notifications.error(`Error reverting changes: ${getErrorMessage(error)}`)
    }
  }

  export const hide = () => {
    revertModal.hide()
  }

  export const show = () => {
    revertModal.show()
  }
</script>

<Modal bind:this={revertModal}>
  <ModalContent
    title="Revert changes"
    confirmText="Revert"
    onConfirm={revert}
    disabled={appName !== $workspaceStore.name}
  >
    <span>
      The changes you have made will be deleted and the workspace reverted back
      to its production state.
    </span>
    <span>Please enter your workspace name to continue.</span>
    <Input bind:value={appName} />
  </ModalContent>
</Modal>
