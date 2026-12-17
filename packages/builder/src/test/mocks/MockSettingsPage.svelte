<script lang="ts">
  import { getContext } from "svelte"
  import type { Readable } from "svelte/store"
  import type { Routing } from "@/types/routing"

  let { label, id }: { label: string; id: string } = $props()
  const routing = getContext<Readable<Routing>>("routing")
</script>

<p>{label}: {id} / {$routing.params?.id}</p>
