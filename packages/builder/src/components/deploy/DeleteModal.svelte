<script lang="ts">
  import { goto as gotoStore } from "@roxi/routify"
  import { get } from "svelte/store"
  import { Input, notifications } from "@budibase/bbui"
  import ConfirmDialog from "@/components/common/ConfirmDialog.svelte"
  import { workspaceStore } from "@/stores/builder"
  import { workspacesStore, enrichedApps } from "@/stores/portal"
  import { API } from "@/api"

  interface Props {
    appId: string
    appName: string
    onDeleteSuccess?: () => void | Promise<void>
  }

  let { appId, appName, onDeleteSuccess = async () => {} }: Props = $props()

  // Routify reads component context when subscribing, before deletion can unmount the modal.
  const goto = get(gotoStore)

  let deleting = $state(false)
  let deletionModal: ConfirmDialog
  let deletionConfirmationAppName = $state<string | null>()

  export const show = () => {
    deletionModal.show()
  }

  export const hide = () => {
    deletionModal.hide()
  }

  const copyName = () => {
    deletionConfirmationAppName = appName
  }

  const getPostDeleteRedirectPath = (deletedAppId: string) => {
    const nextWorkspace = get(enrichedApps).find(
      workspace => workspace.editable && workspace.devId !== deletedAppId
    )
    return nextWorkspace?.devId
      ? `/builder/workspace/${nextWorkspace.devId}`
      : "/"
  }

  const deleteApp = async () => {
    if (!appId) {
      console.error("No app id provided")
      return
    }
    deleting = true
    const deletedCurrentWorkspace = $workspaceStore.appId === appId
    let deletedSuccessfully = false
    try {
      await API.deleteApp(appId)
      deletedSuccessfully = true

      if (deletedCurrentWorkspace) {
        workspaceStore.reset()
      }
      notifications.success("Workspace deleted successfully")
      try {
        await onDeleteSuccess()
      } catch (err) {
        console.error("Post-delete callback failed", err)
      }
      try {
        await workspacesStore.load()
      } catch (err) {
        console.error("Post-delete workspace list refresh failed", err)
      }

      if (deletedCurrentWorkspace) {
        goto(getPostDeleteRedirectPath(appId))
      }
    } catch (err) {
      if (!deletedSuccessfully) {
        notifications.error("Error deleting workspace")
      } else {
        console.error("Post-delete follow-up failed", err)
      }
    } finally {
      deleting = false
    }
  }
</script>

<ConfirmDialog
  bind:this={deletionModal}
  title={`Delete workspace`}
  okText="Delete"
  onOk={deleteApp}
  onCancel={() => (deletionConfirmationAppName = null)}
  disabled={deletionConfirmationAppName !== appName || deleting}
>
  Are you sure you want to delete
  <button type="button" class="app-name" onclick={copyName}>{appName}</button>?

  <br />
  Please enter the workspace name below to confirm.
  <br /><br />
  <Input bind:value={deletionConfirmationAppName} placeholder={appName} />
</ConfirmDialog>

<style>
  .app-name {
    background: none;
    border: 0;
    padding: 0;
    color: inherit;
    font: inherit;
    cursor: pointer;
    font-weight: bold;
  }

  .app-name:focus-visible {
    outline: 2px solid currentColor;
    outline-offset: 2px;
  }
</style>
