<script lang="ts">
  import { CoreSelect, CoreTextField } from "@budibase/bbui"
  import { loadTranslationsByGroup } from "@budibase/frontend-core"
  import {
    FieldType,
    type FieldSchema,
    type UIFieldValidationRule,
  } from "@budibase/types"
  import type { FieldApi, FieldState } from "@/types"
  import Field from "./Field.svelte"
  import {
    type AddressFieldKey,
    type AddressValue,
    getCountryOptions,
    normaliseAddressValue,
    parseAddressDefaultValue,
    updateAddressField,
  } from "./addressUtils"

  export let field: string | undefined = undefined
  export let label: string | undefined = undefined
  export let disabled = false
  export let readonly = false
  export let validation: UIFieldValidationRule[] | undefined = undefined
  export let defaultValue: string | Partial<AddressValue> | undefined =
    undefined
  export let onChange: ((event: { value: AddressValue }) => void) | undefined =
    undefined
  export let runOnInput = false
  export let span = 6
  export let helpText: string | undefined = undefined
  export let align: "left" | "center" | "right" | "justify" | undefined =
    undefined
  export let showAddressLine2 = true

  export let addressLabel = "Address"
  export let addressPlaceholder = "Street address"
  export let addressLine2Label = "Address line 2"
  export let addressLine2Placeholder = "Apartment, suite, unit, etc."
  export let cityLabel = "City / Town"
  export let cityPlaceholder = "City / Town"
  export let stateLabel = "State / Region / Province"
  export let statePlaceholder = "State / Region / Province"
  export let postalCodeLabel = "ZIP / Postcode"
  export let postalCodePlaceholder = "ZIP / Postcode"
  export let countryLabel = "Country"
  export let countryPlaceholder = "Select a country"

  const pickerLabels = loadTranslationsByGroup("picker")

  let fieldState: FieldState<AddressValue> | undefined
  let fieldApi: FieldApi | undefined
  let fieldSchema: FieldSchema | undefined

  $: resolvedDefaultValue = parseAddressDefaultValue(defaultValue)
  $: addressValue = normaliseAddressValue(fieldState?.value)
  $: countryOptions = getCountryOptions(addressValue.country)

  const handleFieldChange = (
    key: AddressFieldKey,
    nextValue: string | null | undefined
  ) => {
    const normalisedNext = nextValue ?? ""
    if (addressValue[key] === normalisedNext) {
      return
    }
    const updated = updateAddressField(fieldState?.value, key, normalisedNext)
    const changed = fieldApi?.setValue(updated)
    if (changed) {
      onChange?.({ value: updated })
    }
  }

  const handleFieldInput = (key: AddressFieldKey, event: Event) => {
    if (!runOnInput) {
      return
    }
    const target = event.target as HTMLInputElement | null
    if (!target) {
      return
    }
    const updated = updateAddressField(fieldState?.value, key, target.value)
    onChange?.({ value: updated })
  }
</script>

<Field
  {label}
  {field}
  {disabled}
  {readonly}
  {validation}
  defaultValue={resolvedDefaultValue}
  {span}
  {helpText}
  type={FieldType.JSON}
  bind:fieldState
  bind:fieldApi
  bind:fieldSchema
>
  {#if fieldState}
    <div class="address-grid">
      <div class="address-subfield address-subfield--full">
        <label
          for={fieldState.fieldId}
          class="spectrum-FieldLabel spectrum-FieldLabel--sizeM sub-label"
        >
          {addressLabel}
        </label>
        <CoreTextField
          updateOnChange={false}
          value={addressValue.address}
          on:change={e => handleFieldChange("address", e.detail)}
          on:input={e => handleFieldInput("address", e)}
          disabled={fieldState.disabled}
          readonly={fieldState.readonly}
          id={fieldState.fieldId}
          placeholder={addressPlaceholder}
          {align}
          autocomplete="address-line1"
        />
      </div>

      {#if showAddressLine2}
        <div class="address-subfield address-subfield--full">
          <label
            for={`${fieldState.fieldId}-addressLine2`}
            class="spectrum-FieldLabel spectrum-FieldLabel--sizeM sub-label"
          >
            {addressLine2Label}
          </label>
          <CoreTextField
            updateOnChange={false}
            value={addressValue.addressLine2}
            on:change={e => handleFieldChange("addressLine2", e.detail)}
            on:input={e => handleFieldInput("addressLine2", e)}
            disabled={fieldState.disabled}
            readonly={fieldState.readonly}
            id={`${fieldState.fieldId}-addressLine2`}
            placeholder={addressLine2Placeholder}
            {align}
            autocomplete="address-line2"
          />
        </div>
      {/if}

      <div class="address-subfield">
        <label
          for={`${fieldState.fieldId}-city`}
          class="spectrum-FieldLabel spectrum-FieldLabel--sizeM sub-label"
        >
          {cityLabel}
        </label>
        <CoreTextField
          updateOnChange={false}
          value={addressValue.city}
          on:change={e => handleFieldChange("city", e.detail)}
          on:input={e => handleFieldInput("city", e)}
          disabled={fieldState.disabled}
          readonly={fieldState.readonly}
          id={`${fieldState.fieldId}-city`}
          placeholder={cityPlaceholder}
          {align}
          autocomplete="address-level2"
        />
      </div>

      <div class="address-subfield">
        <label
          for={`${fieldState.fieldId}-state`}
          class="spectrum-FieldLabel spectrum-FieldLabel--sizeM sub-label"
        >
          {stateLabel}
        </label>
        <CoreTextField
          updateOnChange={false}
          value={addressValue.state}
          on:change={e => handleFieldChange("state", e.detail)}
          on:input={e => handleFieldInput("state", e)}
          disabled={fieldState.disabled}
          readonly={fieldState.readonly}
          id={`${fieldState.fieldId}-state`}
          placeholder={statePlaceholder}
          {align}
          autocomplete="address-level1"
        />
      </div>

      <div class="address-subfield">
        <label
          for={`${fieldState.fieldId}-postalCode`}
          class="spectrum-FieldLabel spectrum-FieldLabel--sizeM sub-label"
        >
          {postalCodeLabel}
        </label>
        <CoreTextField
          updateOnChange={false}
          value={addressValue.postalCode}
          on:change={e => handleFieldChange("postalCode", e.detail)}
          on:input={e => handleFieldInput("postalCode", e)}
          disabled={fieldState.disabled}
          readonly={fieldState.readonly}
          id={`${fieldState.fieldId}-postalCode`}
          placeholder={postalCodePlaceholder}
          {align}
          autocomplete="postal-code"
        />
      </div>

      <div class="address-subfield">
        <label
          for={`${fieldState.fieldId}-country`}
          class="spectrum-FieldLabel spectrum-FieldLabel--sizeM sub-label"
        >
          {countryLabel}
        </label>
        <CoreSelect
          value={addressValue.country || null}
          on:change={e => handleFieldChange("country", e.detail)}
          disabled={fieldState.disabled}
          readonly={fieldState.readonly}
          id={`${fieldState.fieldId}-country`}
          options={countryOptions}
          placeholder={countryPlaceholder}
          autocomplete={true}
          searchPlaceholder={pickerLabels.searchPlaceholder}
        />
      </div>
    </div>
  {/if}
</Field>

<style>
  .address-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--spectrum-global-dimension-size-150);
    width: 100%;
  }

  .address-subfield {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .address-subfield--full {
    grid-column: 1 / -1;
  }

  .sub-label {
    padding-bottom: var(--spectrum-global-dimension-size-50);
  }

  @media (max-width: 520px) {
    .address-grid {
      grid-template-columns: minmax(0, 1fr);
    }
  }
</style>
