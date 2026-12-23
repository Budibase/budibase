<script lang="ts">
  import { Modal } from "@budibase/bbui"
  import DeleteModal from "@/components/deploy/DeleteModal.svelte"
  import { licensing } from "@/stores/portal"
  import DuplicateWorkspaceModal from "./DuplicateWorkspaceModal.svelte"
  import ExportWorkspaceModal from "./ExportWorkspaceModal.svelte"
  import type { EnrichedWorkspace } from "@/types"

  interface Props {
    app: EnrichedWorkspace
  }

  let { app }: Props = $props()

  let exportPublishedVersion = $state(false)

  let deleteModal = $state<DeleteModal>()
  let exportModal: Modal
  let duplicateModal: Modal

  export const showDuplicateModal = () => {
    duplicateModal.show()
  }

  export const showExportDevModal = () => {
    exportPublishedVersion = false
    exportModal.show()
  }

  export const showExportProdModal = () => {
    exportPublishedVersion = true
    exportModal.show()
  }

  export const showDeleteModal = () => {
    deleteModal?.show()
  }
</script>

{#if app.devId}
  <DeleteModal
    bind:this={deleteModal}
    appId={app.devId}
    appName={app.name}
    onDeleteSuccess={async () => {
      await licensing.init()
    }}
  />
{/if}

<Modal bind:this={exportModal}>
  <ExportWorkspaceModal
    appId={app.devId || ""}
    published={exportPublishedVersion}
  />
</Modal>

<Modal bind:this={duplicateModal}>
  <DuplicateWorkspaceModal
    appId={app.devId || ""}
    appName={app.name}
    onDuplicateSuccess={async () => {
      await licensing.init()
    }}
  />
</Modal>
