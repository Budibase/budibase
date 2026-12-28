<script lang="ts">
  import { Icon } from "@budibase/bbui"
  import { API } from "@/api"
  import type { WorkspaceFavourite } from "@budibase/types"
  import { workspaceFavouriteStore } from "@/stores/builder"

  interface Props {
    favourite?: WorkspaceFavourite
    size?: "S" | "XS" | "M" | "L" | "XL" | "XXL" | "XXXL"
  }

  let { favourite, size = "XS" }: Props = $props()
  let waiting = $state(false)
</script>

{#if favourite}
  <span class="favouriteStar" class:favourite={!!favourite._id}>
    <Icon
      name="star"
      hoverable
      weight={favourite._id ? "fill" : "regular"}
      {size}
      on:click={async e => {
        e.stopPropagation()
        e.preventDefault()
        if (!favourite || waiting) {
          return
        }
        waiting = true
        try {
          if (favourite._id && favourite._rev) {
            await API.workspace.delete(favourite._id, favourite._rev)
          } else {
            await API.workspace.create({
              resourceId: favourite.resourceId,
              resourceType: favourite.resourceType,
            })
          }
          await workspaceFavouriteStore.sync()
        } catch (e) {
          console.error("Workspace favourite update failed", e)
        } finally {
          waiting = false
        }
      }}
      disabled={waiting}
    />
  </span>
{/if}

<style>
  .favouriteStar.favourite {
    --color: var(--spectrum-global-color-gray-600);
    --hover-color: var(--spectrum-global-color-gray-600);
  }
</style>
