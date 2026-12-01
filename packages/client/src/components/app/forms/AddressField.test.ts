// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"
import { flushSync, mount, unmount } from "svelte"
import { FieldType } from "@budibase/types"
import AddressFormHarness from "./tests/AddressFormHarness.svelte"

if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
}

if (!Element.prototype.animate) {
  Element.prototype.animate = () =>
    ({
      cancel: () => {},
      finished: Promise.resolve(),
    }) as unknown as Animation
}

if (!Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = () => {}
}

describe("AddressField component", () => {
  let mounted: ReturnType<typeof mount> | null = null
  let container: HTMLDivElement | null = null

  const renderHarness = (props: Record<string, any> = {}) => {
    document.body.classList.add("spectrum")
    container = document.createElement("div")
    document.body.appendChild(container)
    let latestContext: Record<string, any> = {}
    let latestActions: Record<string, Function> = {}

    mounted = mount(AddressFormHarness, {
      target: container,
      props: {
        ...props,
        onContextUpdate: (
          data: Record<string, any>,
          actions: Record<string, Function>
        ) => {
          latestContext = data
          latestActions = actions
        },
      },
    })
    flushSync()

    return {
      container,
      getFormValue: () => latestContext["form-component-1"]?.__value,
      getActions: () => latestActions,
    }
  }

  const getInputByLabel = (root: HTMLElement, labelText: string) => {
    const labels = Array.from(root.querySelectorAll("label"))
    const label = labels.find(el => el.textContent?.trim() === labelText)
    if (!label) {
      throw new Error(`Label not found: ${labelText}`)
    }
    const forId = label.getAttribute("for")
    if (!forId) {
      throw new Error(`Label has no for attribute: ${labelText}`)
    }
    const element = root.querySelector<HTMLElement>(`[id="${forId}"]`)
    if (!element) {
      throw new Error(`Control not found for id: ${forId}`)
    }
    return element
  }

  const setTextFieldValue = (input: HTMLInputElement, value: string) => {
    input.value = value
    input.dispatchEvent(new Event("input", { bubbles: true }))
    input.dispatchEvent(new Event("blur", { bubbles: true }))
    flushSync()
  }

  const selectCountry = (root: HTMLElement, countryName: string) => {
    const trigger = getInputByLabel(root, "Country") as HTMLButtonElement
    trigger.click()
    flushSync()
    const options = Array.from(
      document.body.querySelectorAll<HTMLElement>(".spectrum-Menu-item")
    )
    const match = options.find(
      option => option.textContent?.trim() === countryName
    )
    if (!match) {
      throw new Error(`Country option not found: ${countryName}`)
    }
    match.click()
    flushSync()
  }

  afterEach(() => {
    if (mounted) {
      unmount(mounted)
      mounted = null
    }
    if (container) {
      container.remove()
      container = null
    }
    document.body.innerHTML = ""
    document.body.classList.remove("spectrum")
  })

  it("renders all six address fields with accessible labels", () => {
    const { container } = renderHarness()

    expect(container.textContent).toContain("Delivery Address")
    expect(getInputByLabel(container, "Address")).toBeInstanceOf(
      HTMLInputElement
    )
    expect(getInputByLabel(container, "Address line 2")).toBeInstanceOf(
      HTMLInputElement
    )
    expect(getInputByLabel(container, "City / Town")).toBeInstanceOf(
      HTMLInputElement
    )
    expect(
      getInputByLabel(container, "State / Region / Province")
    ).toBeInstanceOf(HTMLInputElement)
    expect(getInputByLabel(container, "ZIP / Postcode")).toBeInstanceOf(
      HTMLInputElement
    )
    expect(getInputByLabel(container, "Country")).toBeInstanceOf(
      HTMLButtonElement
    )
  })

  it("collects all six field values without overwriting sibling fields and submits structured data", () => {
    const onChange = vi.fn()
    const { container, getFormValue, getActions } = renderHarness({
      field: "shippingAddress",
      onChange,
    })

    setTextFieldValue(
      getInputByLabel(container, "Address") as HTMLInputElement,
      "1600 Amphitheatre Parkway"
    )
    setTextFieldValue(
      getInputByLabel(container, "Address line 2") as HTMLInputElement,
      "Building 40"
    )
    setTextFieldValue(
      getInputByLabel(container, "City / Town") as HTMLInputElement,
      "Mountain View"
    )
    setTextFieldValue(
      getInputByLabel(
        container,
        "State / Region / Province"
      ) as HTMLInputElement,
      "CA"
    )
    setTextFieldValue(
      getInputByLabel(container, "ZIP / Postcode") as HTMLInputElement,
      "94043"
    )
    selectCountry(container, "United States")

    const expected = {
      address: "1600 Amphitheatre Parkway",
      addressLine2: "Building 40",
      city: "Mountain View",
      state: "CA",
      postalCode: "94043",
      country: "United States",
    }

    expect(getFormValue()).toEqual({ shippingAddress: expected })
    expect(onChange).toHaveBeenLastCalledWith({ value: expected })

    // Update a single field and confirm the remaining five fields are preserved
    setTextFieldValue(
      getInputByLabel(container, "City / Town") as HTMLInputElement,
      "Palo Alto"
    )
    expect(getFormValue()).toEqual({
      shippingAddress: {
        ...expected,
        city: "Palo Alto",
      },
    })

    const isValid = getActions().ValidateForm()
    flushSync()
    expect(isValid).toBe(true)
  })

  it("handles optional address line 2 and empty initial values cleanly", () => {
    const { container, getFormValue, getActions } = renderHarness({
      field: "address",
      validation: [
        {
          type: FieldType.JSON,
          constraint: "required",
          error: "Address is required",
        },
      ],
    })

    setTextFieldValue(
      getInputByLabel(container, "Address") as HTMLInputElement,
      "10 Downing Street"
    )
    setTextFieldValue(
      getInputByLabel(container, "City / Town") as HTMLInputElement,
      "London"
    )
    setTextFieldValue(
      getInputByLabel(container, "ZIP / Postcode") as HTMLInputElement,
      "SW1A 2AA"
    )
    selectCountry(container, "United Kingdom")

    expect(getActions().ValidateForm()).toBe(true)
    flushSync()
    expect(container.querySelector(".error")).toBeNull()
    expect(getFormValue()).toEqual({
      address: {
        address: "10 Downing Street",
        addressLine2: "",
        city: "London",
        state: "",
        postalCode: "SW1A 2AA",
        country: "United Kingdom",
      },
    })
  })

  it("validates required address fields and clears errors after input or reset", () => {
    const { container, getActions, getFormValue } = renderHarness({
      field: "address",
      validation: [
        {
          type: FieldType.JSON,
          constraint: "required",
          error: "Address is required",
        },
      ],
    })

    expect(getActions().ValidateForm()).toBe(false)
    flushSync()
    expect(container.querySelector(".error")?.textContent).toContain(
      "Address is required"
    )

    setTextFieldValue(
      getInputByLabel(container, "Address") as HTMLInputElement,
      "221B Baker Street"
    )
    expect(container.querySelector(".error")).toBeNull()
    expect(getActions().ValidateForm()).toBe(true)

    getActions().ClearForm()
    flushSync()
    expect(getFormValue()).toEqual({
      address: {
        address: "",
        addressLine2: "",
        city: "",
        state: "",
        postalCode: "",
        country: "",
      },
    })
  })

  it("populates from initialValues and respects table schema validation", () => {
    const { container, getFormValue, getActions } = renderHarness({
      field: "address",
      schema: {
        address: {
          name: "address",
          type: FieldType.JSON,
          constraints: {
            type: "object",
            presence: true,
          },
        },
      },
      initialValues: {
        address: {
          address: "1 Infinite Loop",
          city: "Cupertino",
          state: "CA",
          postalCode: "95014",
          country: "United States",
        },
      },
    })

    expect(
      (getInputByLabel(container, "Address") as HTMLInputElement).value
    ).toBe("1 Infinite Loop")
    expect(
      (getInputByLabel(container, "City / Town") as HTMLInputElement).value
    ).toBe("Cupertino")
    expect(getActions().ValidateForm()).toBe(true)
    expect(getFormValue()).toEqual({
      address: {
        address: "1 Infinite Loop",
        city: "Cupertino",
        state: "CA",
        postalCode: "95014",
        country: "United States",
      },
    })
  })

  it("ignores user input when disabled or readonly", () => {
    const onChange = vi.fn()
    const { container, getFormValue } = renderHarness({
      field: "address",
      disabled: true,
      onChange,
    })

    const addressInput = getInputByLabel(
      container,
      "Address"
    ) as HTMLInputElement
    expect(addressInput.disabled).toBe(true)
    setTextFieldValue(addressInput, "Should not apply")

    expect(onChange).not.toHaveBeenCalled()
    expect(getFormValue().address.address).toBe("")
  })

  it("hides address line 2 when showAddressLine2 is false", () => {
    const { container } = renderHarness({
      showAddressLine2: false,
    })

    const labels = Array.from(container.querySelectorAll("label")).map(l =>
      l.textContent?.trim()
    )
    expect(labels).not.toContain("Address line 2")
  })
})
