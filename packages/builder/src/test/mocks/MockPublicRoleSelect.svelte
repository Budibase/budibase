<script lang="ts">
  export let value = ""
  export let placeholder: string | undefined = undefined
  export let allowPublic = true
  export let onChange: (role: string) => void = () => {}
</script>

<span data-testid="selected-role">{value || placeholder}</span>
{#if allowPublic}
  <button type="button" on:click={() => onChange("PUBLIC")}>Public</button>
{/if}
<button type="button" on:click={() => onChange("BASIC")}>Basic</button>
