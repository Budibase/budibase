<script lang="ts">
  import { setContext } from "svelte"
  import { writable } from "svelte/store"
  import type { TableSchema, UIFieldValidationRule } from "@budibase/types"
  import InnerForm from "../InnerForm.svelte"
  import AddressField from "../AddressField.svelte"
  import MockProvider from "./MockProvider.svelte"
  import TestComponentContext from "./TestComponentContext.svelte"
  import { ActionTypes } from "@/constants"
  import type { AddressValue } from "../addressUtils"

  export let field = "address"
  export let label: string | undefined = "Delivery Address"
  export let disabled = false
  export let readonly = false
  export let showAddressLine2 = true
  export let validation: UIFieldValidationRule[] | undefined = undefined
  export let defaultValue: string | Partial<AddressValue> | undefined =
    undefined
  export let initialValues: Record<string, any> | undefined = undefined
  export let schema: TableSchema | undefined = undefined
  export let onChange: ((event: { value: AddressValue }) => void) | undefined =
    undefined
  export let onContextUpdate:
    | ((data: Record<string, any>, actions: Record<string, Function>) => void)
    | undefined = undefined

  const providedData: Record<string, any> = {}
  const providedActions: Record<string, Function> = {}

  const mockContextStore = {
    subscribe: writable({}).subscribe,
    actions: {
      provideData: (key: string, data: any) => {
        providedData[key] = data
        onContextUpdate?.(providedData, providedActions)
      },
      provideAction: (key: string, type: string, callback: Function) => {
        providedActions[`${key}:${type}`] = callback
        providedActions[type] = callback
        onContextUpdate?.(providedData, providedActions)
      },
    },
  }

  setContext("context", mockContextStore)
  setContext(
    "component",
    writable({
      id: "form-component-1",
      name: "Address Field",
      styles: {},
      editing: false,
    })
  )
  setContext("sdk", {
    styleable: () => ({}),
    builderStore: writable({ inBuilder: false }),
    Provider: MockProvider,
    ActionTypes,
    ContextScopes: { Global: "global", Local: "local" },
  })

  const currentStep = writable(1)
</script>

<InnerForm {disabled} {readonly} {initialValues} {schema} {currentStep}>
  <TestComponentContext id="address-component-1">
    <AddressField
      {field}
      {label}
      {disabled}
      {readonly}
      {showAddressLine2}
      {validation}
      {defaultValue}
      {onChange}
    />
  </TestComponentContext>
</InnerForm>
