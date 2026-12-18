<script lang="ts">
  import ManageAccessButton from "./ManageAccessButton.svelte"
  import PublicTableBanner from "../alert/grid/PublicTableBanner.svelte"
  import { permissions as permissionsStore } from "@/stores/builder"
  import { Roles } from "@/constants/backend"

  export let resourceId: string
  export let warnAboutPublicUse = true

  let isPublicTable = false

  const loadPublicTableStatus = async (id: string, warn: boolean) => {
    if (!warn) {
      isPublicTable = false
      return
    }
    const response = await permissionsStore.forResourceDetailed(id)
    if (id !== resourceId || !warnAboutPublicUse) return
    isPublicTable = Object.values(response.permissions || {}).some(
      permission => permission.role === Roles.PUBLIC
    )
  }

  $: loadPublicTableStatus(resourceId, warnAboutPublicUse)
</script>

<ManageAccessButton
  {resourceId}
  {warnAboutPublicUse}
  on:permissionsChanged={() =>
    loadPublicTableStatus(resourceId, warnAboutPublicUse)}
/>
{#if isPublicTable}
  <PublicTableBanner />
{/if}
