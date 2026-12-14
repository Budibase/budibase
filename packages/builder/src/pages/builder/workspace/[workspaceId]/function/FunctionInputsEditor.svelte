<svelte:options runes={true} />

<script lang="ts">
  import { Button } from "@budibase/bbui"
  import {
    MAX_FUNCTION_INPUTS,
    validateFunctionInputSchema,
  } from "@budibase/shared-core"
  import type {
    FunctionInputDefinition,
    FunctionInputType,
  } from "@budibase/types"
  import RailSectionHeader from "@/components/common/RailSectionHeader.svelte"
  import SchemaFieldRow from "@/components/common/SchemaFieldRow.svelte"
  import { getErrorMessage } from "@/helpers/errors"
  import FunctionPanelIntro from "./FunctionPanelIntro.svelte"

  export interface Props {
    inputSchema?: FunctionInputDefinition[]
    onSave: (_inputSchema: FunctionInputDefinition[]) => Promise<void>
    onDirtyChange?: (_dirty: boolean) => void
  }

  let { inputSchema = [], onSave, onDirtyChange = () => {} }: Props = $props()
  const typeOptions: { label: string; value: FunctionInputType }[] = [
    { label: "String", value: "string" },
    { label: "Number", value: "number" },
    { label: "Boolean", value: "boolean" },
    { label: "Object", value: "object" },
    { label: "Array", value: "array" },
  ]

  let drafts = $state<FunctionInputDefinition[]>([])
  let syncedSchema = $state("")
  let saving = $state(false)
  let saveError = $state("")
  let errors = $state<string[]>([])
  let inputErrors = $state<string[][]>([])
  let dirty = $derived(JSON.stringify(drafts) !== syncedSchema)
  let empty = $derived(!drafts.length && !dirty)

  $effect(() => {
    const serialized = JSON.stringify(inputSchema)
    if (serialized !== syncedSchema) {
      drafts = inputSchema.map(({ name, type }) => ({
        name,
        type,
      }))
      syncedSchema = serialized
      saveError = ""
      errors = []
      inputErrors = []
    }
  })
  $effect(() => {
    onDirtyChange(dirty)
  })

  const clearResolvedErrors = () => {
    if (!inputErrors.some(messages => messages.length) && !errors.length) {
      return
    }
    const remainingErrors = validateFunctionInputSchema(drafts)
    inputErrors = inputErrors.map((messages, index) =>
      messages.filter(message =>
        remainingErrors.some(
          error => error.index === index && error.message === message
        )
      )
    )
    errors = errors.filter(message =>
      remainingErrors.some(
        error => error.index === undefined && error.message === message
      )
    )
  }

  const save = async () => {
    saveError = ""
    const validationErrors = validateFunctionInputSchema(drafts)
    inputErrors = drafts.map((_, index) =>
      validationErrors
        .filter(error => error.index === index)
        .map(error => error.message)
    )
    errors = validationErrors
      .filter(error => error.index === undefined)
      .map(error => error.message)
    if (validationErrors.length) {
      return
    }
    saving = true
    try {
      await onSave(drafts.map(input => ({ ...input })))
    } catch (error) {
      saveError = getErrorMessage(error) || "Unable to save inputs"
    } finally {
      saving = false
    }
  }
</script>

{#snippet saveButton()}
  <Button primary size="S" disabled={saving || !dirty} on:click={save}>
    {saving ? "Saving..." : "Save"}
  </Button>
{/snippet}

<div class="inputs-panel">
  <RailSectionHeader
    title="Inputs"
    actions={empty ? undefined : saveButton}
    inlineActions
  />
  <FunctionPanelIntro
    description="Define the values this function can receive when it runs."
  >
    <Button
      secondary
      disabled={saving || drafts.length >= MAX_FUNCTION_INPUTS}
      on:click={() => {
        drafts = [...drafts, { name: "", type: "string" }]
      }}
    >
      Add input
    </Button>
  </FunctionPanelIntro>
  {#each drafts as input, index}
    <div class="input" role="group" aria-label={`Input ${index + 1}`}>
      <SchemaFieldRow
        name={input.name}
        type={input.type}
        options={typeOptions}
        placeholder="Enter input name"
        removeLabel={`Remove input ${index + 1}`}
        disabled={saving}
        updateOnChange
        onNameChange={name => {
          input.name = name
          clearResolvedErrors()
        }}
        onTypeChange={type => {
          input.type = type
          clearResolvedErrors()
        }}
        onRemove={() => {
          drafts = drafts.filter((_, i) => i !== index)
          inputErrors = inputErrors.filter((_, i) => i !== index)
          clearResolvedErrors()
        }}
      />
      {#if inputErrors[index]?.length}
        <div role="alert">
          {#each inputErrors[index] as error}<p>{error}</p>{/each}
        </div>
      {/if}
    </div>
  {/each}
  {#if !drafts.length && dirty}<p>Save to remove all inputs.</p>{/if}
  {#if errors.length}
    <div role="alert">
      {#each errors as error}<p>{error}</p>{/each}
    </div>
  {/if}
  {#if saveError}<p role="alert">{saveError}</p>{/if}
</div>

<style>
  .inputs-panel {
    --schema-field-type-width: 8rem;
    display: flex;
    flex-direction: column;
    gap: var(--spacing-m);
    font-size: 13px;
  }
  p {
    margin: 0;
    color: var(--spectrum-global-color-gray-700);
    line-height: 1.5;
  }
  .input {
    display: flex;
    flex-direction: column;
    gap: 10px;
    min-width: 0;
  }
  [role="alert"] p,
  p[role="alert"] {
    color: var(--spectrum-global-color-red-700);
  }
</style>
