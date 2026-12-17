<script lang="ts">
  export let title = ""
  export let body = ""
  export let okText = "Confirm"
  export let cancelText = "Cancel"
  export let onOk: () => void | Promise<void> = () => {}
  export let onCancel: () => void = () => {}

  let visible = false
  export const show = () => (visible = true)
  export const hide = () => {
    visible = false
    onCancel()
  }

  async function confirm() {
    await onOk()
    hide()
  }
</script>

{#if visible}
  <div role="dialog" aria-label={title}>
    <h2>{title}</h2>
    {body}
    <slot />
    <button type="button" on:click={hide}>{cancelText}</button>
    <button type="button" on:click={confirm}>{okText}</button>
  </div>
{/if}
