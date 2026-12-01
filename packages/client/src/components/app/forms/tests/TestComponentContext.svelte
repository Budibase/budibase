<script lang="ts">
  import { setContext } from "svelte"
  import { writable } from "svelte/store"

  export let id: string
  export let name = "Address Field"

  setContext(
    "component",
    writable({
      id,
      name,
      styles: {},
      editing: false,
    })
  )
</script>

<slot />
