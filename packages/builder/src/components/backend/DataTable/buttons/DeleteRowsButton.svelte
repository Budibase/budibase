<script lang="ts">
  import { createEventDispatcher } from "svelte"
  import { Button } from "@budibase/bbui"
  import ConfirmDialog from "@/components/common/ConfirmDialog.svelte"

  interface ModalRef {
    show: () => void
    hide: () => void
  }

  export let selectedRows: unknown[] = []
  export let deleteRows: (rows: unknown[]) => void | Promise<void>
  export let item: string = "row"
  export let action: string = "Delete"
  export let confirmationNote: string | undefined = undefined
  export let confirmationTitle: string | undefined
  export let confirmationButtonText: string | undefined

  const dispatch = createEventDispatcher()
  let modal: ModalRef | undefined

  const showModal = () => {
    modal?.show()
  }

  async function confirmDeletion() {
    await deleteRows(selectedRows)
    modal?.hide()
    dispatch("updaterows")
  }

  $: text = `${item}${selectedRows?.length === 1 ? "" : "s"}`
</script>

<Button icon="trash" warning quiet on:click={showModal}>
  {action}
  {selectedRows.length}
  {text}
</Button>
<ConfirmDialog
  bind:this={modal}
  okText={confirmationButtonText || action}
  onOk={confirmDeletion}
  title={confirmationTitle || `Confirm ${action}`}
>
  Are you sure you want to {action.toLowerCase()}
  {selectedRows.length}
  {text}?
  {#if confirmationNote}
    <p>{confirmationNote}</p>
  {/if}
</ConfirmDialog>
