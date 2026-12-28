<script lang="ts">
  import type { MatchedRoute, Routing } from "@/types/routing"
  import { setContext, type Component } from "svelte"
  import { derived } from "svelte/store"
  import { memo } from "@budibase/frontend-core"

  interface Props {
    route?: MatchedRoute
  }

  let { route }: Props = $props()

  const memoRoute = memo<MatchedRoute | undefined>()
  const routing = derived(
    memoRoute,
    ($route): Routing => ({
      params: { ...$route?.params },
    })
  )
  setContext("routing", routing)

  $effect.pre(() => {
    memoRoute.set(route)
  })

  const entry = $derived($memoRoute?.entry)
  let Page = $state.raw<Component<Record<string, unknown>>>()

  // Keep the last page while the next route is being resolved.
  $effect.pre(() => {
    if (entry?.path && entry.component) {
      Page = entry.component
    }
  })
</script>

{#if Page}
  {#key entry?.path}
    <Page {...entry?.props} {...$memoRoute?.params} />
  {/key}
{/if}
