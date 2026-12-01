<script lang="ts">
  import { getContext } from "svelte"

  export let data: any = undefined
  export let actions: Array<{ type: string; callback: Function }> | undefined =
    undefined
  export let key: string | undefined = undefined

  const context = getContext<any>("context")
  const component = getContext<any>("component")
  $: providerKey = key || $component?.id || "provider"

  $: if (data !== undefined) {
    context?.actions?.provideData?.(providerKey, data)
  }

  $: actions?.forEach(({ type, callback }) => {
    context?.actions?.provideAction?.(providerKey, type, callback)
  })
</script>

<slot />
