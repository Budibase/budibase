import { fireEvent, render } from "@testing-library/svelte"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import OptionsEditor from "./OptionsEditor.svelte"

interface PickerOption {
  id?: string
  label: string
  value: string
}

const openDrawer = async (value: PickerOption[]) => {
  const onChange = vi.fn<(event: CustomEvent<PickerOption[]>) => void>()
  const result = render(OptionsEditor, {
    props: { value },
    events: { change: onChange },
  })
  await fireEvent.click(result.getByText("Define Options"))

  const labelInputs = () =>
    result.getAllByPlaceholderText("Label") as HTMLInputElement[]

  return {
    getLabels: () => labelInputs().map(input => input.value),
    editLabel: ({ index, label }: { index: number; label: string }) =>
      fireEvent.input(labelInputs()[index], { target: { value: label } }),
    removeOption: (index: number) =>
      fireEvent.click(result.getAllByLabelText("x")[index]),
    save: async () => {
      await fireEvent.click(result.getByText("Save"))
      return onChange.mock.calls[0][0].detail
    },
    close: result.unmount,
  }
}

describe("OptionsEditor", () => {
  let modalContainer: HTMLDivElement

  beforeEach(() => {
    modalContainer = document.createElement("div")
    modalContainer.className = "modal-container"
    document.body.appendChild(modalContainer)
  })

  afterEach(() => {
    modalContainer.remove()
  })

  it.each([
    { name: "missing", ids: [undefined, undefined, undefined] },
    { name: "duplicate", ids: ["same", "same", "same"] },
  ])(
    "edits, removes, saves and reopens options with $name ids",
    async ({ ids }) => {
      const drawer = await openDrawer([
        { id: ids[0], label: "A", value: "a" },
        { id: ids[1], label: "B", value: "b" },
        { id: ids[2], label: "C", value: "c" },
      ])
      await drawer.editLabel({ index: 0, label: "Edited" })
      await drawer.removeOption(1)
      const saved = await drawer.save()
      drawer.close()

      expect(saved).toEqual([
        { id: ids[0], label: "Edited", value: "a" },
        { id: ids[2], label: "C", value: "c" },
      ])

      const reopened = await openDrawer(structuredClone(saved))
      expect(reopened.getLabels()).toEqual(["Edited", "C"])
    }
  )
})
