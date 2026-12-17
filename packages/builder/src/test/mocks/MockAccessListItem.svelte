<script lang="ts">
  import { createEventDispatcher } from "svelte"

  export let title = ""
  const dispatch = createEventDispatcher()
</script>

<button type="button" on:click={() => dispatch("click")}>{title}</button>
