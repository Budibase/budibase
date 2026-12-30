import { fireEvent, render, screen, waitFor } from "@testing-library/svelte"
import { ResourceType } from "@budibase/types"
import { describe, expect, it, vi } from "vitest"
import MockBody from "@/test/mocks/MockBody.svelte"
import MockCheckbox from "@/test/mocks/MockCheckbox.svelte"
import MockModalContent from "@/test/mocks/MockModalContent.svelte"
import MockSelect from "@/test/mocks/MockSelect.svelte"
import ExportProjectModal from "./ExportProjectModal.svelte"

vi.mock("@budibase/bbui", () => ({
  Body: MockBody,
  Checkbox: MockCheckbox,
  Toggle: MockCheckbox,
  Select: MockSelect,
  ModalContent: MockModalContent,
  InlineAlert: MockBody,
}))

const projects = [
  {
    _id: "project_one",
    _rev: "1-a",
    name: "Sales",
    createdAt: "2026-01-01",
    updatedAt: "2026-01-01",
  },
]
describe("Project export", () => {
  it("exports only selected dependencies", async () => {
    const onConfirm = vi.fn()
    render(ExportProjectModal, {
      projects,
      onConfirm,
      loadDependencies: async () => [
        { id: "ta_contacts", name: "Contacts", type: ResourceType.TABLE },
        { id: "ta_sales", name: "Sales", type: ResourceType.TABLE },
      ],
    })
    await fireEvent.click(await screen.findByLabelText(/Contacts/))
    await fireEvent.click(screen.getByRole("button", { name: "Export" }))
    expect(onConfirm).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "project_one",
        dependencyIds: ["ta_sales"],
        includeRows: false,
      })
    )
  })
  it("blocks export when dependencies cannot be loaded", async () => {
    const loadDependencies = vi.fn().mockRejectedValue(new Error("Failed"))
    render(ExportProjectModal, { projects, loadDependencies })
    await waitFor(() =>
      expect(loadDependencies).toHaveBeenCalledWith("project_one")
    )
    await waitFor(() =>
      expect(screen.queryByText(/Loading dependencies/)).not.toBeInTheDocument()
    )
    expect(screen.getByRole("button", { name: "Export" })).toBeDisabled()
  })
})
