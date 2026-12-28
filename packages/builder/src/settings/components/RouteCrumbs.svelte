<script lang="ts">
  import { Breadcrumbs, Breadcrumb } from "@/components/portal/page"
  import { bb } from "@/stores/bb"
  import type { MatchedRoute } from "@/types/routing"

  import { resolvePathParams, resolveTitle } from "../routeHelpers"

  interface Props {
    matched: MatchedRoute | undefined
    locked: string | undefined
  }

  let { matched, locked }: Props = $props()

  const route = $derived(matched?.entry)
  const params = $derived(matched?.params || {})
</script>

<Breadcrumbs>
  {#if !route?.crumbs?.length}
    <Breadcrumb text={route?.section} />
  {:else}
    {#each route?.crumbs || [] as crumb, idx}
      {@const isLast = idx == (route?.crumbs?.length || 0) - 1}
      {@const crumbPath = resolvePathParams(crumb.path, params)}
      {#if isLast}
        <Breadcrumb>
          <div class="last-crumb-content">
            {resolveTitle(crumb.title, crumbPath)}
          </div>
        </Breadcrumb>
      {:else}
        <Breadcrumb
          text={resolveTitle(crumb.title, crumbPath)}
          {...!locked && {
            onClick: () => bb.settings(crumbPath),
          }}
        />
      {/if}
    {/each}
  {/if}
</Breadcrumbs>
