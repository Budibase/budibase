<script lang="ts">
  import ManageAccessButton from "./ManageAccessButton.svelte"
  import PublicTableBanner from "../alert/grid/PublicTableBanner.svelte"

  export let resourceId: string
  export let warnAboutPublicUse = true

  let publicTableId: string | null = null
</script>

<ManageAccessButton {resourceId} {warnAboutPublicUse} bind:publicTableId />
{#if publicTableId === resourceId}
  <PublicTableBanner />
{/if}
