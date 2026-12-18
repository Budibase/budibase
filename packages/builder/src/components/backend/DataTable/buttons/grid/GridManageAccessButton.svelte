<script>
  import ManageAccessButton from "../ManageAccessButton.svelte"
  import { getContext } from "svelte"

  const { datasource } = getContext("grid")

  /** @type {string | null} */
  export let publicTableId = null

  $: ds = $datasource
  $: resourceId = ds?.type === "table" ? ds.tableId : ds?.id
</script>

<ManageAccessButton
  {resourceId}
  isTable={ds?.type === "table"}
  bind:publicTableId
/>
