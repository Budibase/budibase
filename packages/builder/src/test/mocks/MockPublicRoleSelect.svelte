<script lang="ts">
  export let value = ""
  export let placeholder: string | undefined = undefined
  export let allowPublic = true
  export let onChange: (role: string) => void = () => {}

  function choose(role: string) {
    value = role
    onChange(role)
  }
</script>

<span data-testid="selected-role">{value || placeholder}</span>
{#if allowPublic}
  <button type="button" on:click={() => choose("PUBLIC")}>Public</button>
{/if}
<button type="button" on:click={() => choose("BASIC")}>Basic</button>
