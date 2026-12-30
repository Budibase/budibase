import { fireEvent, render, screen, within } from "@testing-library/svelte"
import { describe, expect, it, vi } from "vitest"
import MockButton from "@/test/mocks/MockButton.svelte"
import MockBody from "@/test/mocks/MockBody.svelte"
import MockCheckbox from "@/test/mocks/MockCheckbox.svelte"
import MockModalContent from "@/test/mocks/MockModalContent.svelte"
import MockSelect from "@/test/mocks/MockSelect.svelte"
import MockSlot from "@/test/mocks/MockSlot.svelte"

const projectFixtures = vi.hoisted(() => [
  {
    _id: "project_1",
    _rev: "1-project",
    name: "Operations",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  },
  {
    _id: "project_3",
    _rev: "1-finance",
    name: "Finance",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  },
  {
    _id: "project_2",
    _rev: "1-reporting",
    name: "Reporting",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  },
])

vi.mock("@budibase/bbui", () => ({
  Body: MockBody,
  Button: MockButton,
  keepOpen: Symbol("keepOpen"),
  Checkbox: MockCheckbox,
  Icon: MockSlot,
  ModalContent: MockModalContent,
  Multiselect: MockSelect,
  ProgressCircle: MockSlot,
}))

vi.mock("@/stores/portal", async () => {
  const { readable } = await import("svelte/store")
  return {
    projectsStore: Object.assign(readable(projectFixtures), {
      ensureFetched: vi.fn().mockResolvedValue(undefined),
    }),
  }
})

vi.mock("@/stores/builder", async () => {
  const { readable } = await import("svelte/store")
  return { workspaceStore: readable({ appId: "app_1" }) }
})

import AssignProjectModal from "./AssignProjectModal.svelte"

const resource = {
  id: "workspace_app_1",
  revision: "1-rev",
  name: "Operations",
  typeLabel: "App",
  projectIds: ["project_1"],
}
const selectProjects = async (projectNames: string[]) => {
  const projectSelect = screen.getByLabelText("Projects")
  for (const option of within(projectSelect).getAllByRole("option")) {
    const projectOption = option as HTMLOptionElement
    projectOption.selected = projectNames.includes(projectOption.text)
  }
  await fireEvent.change(projectSelect)
}
describe("AssignProjectModal", () => {
  it("saves only the membership and original revision", async () => {
    const onConfirm = vi.fn()
    const { rerender } = render(AssignProjectModal, { resource, onConfirm })
    await selectProjects(["Finance"])
    await rerender({
      resource: { ...resource, revision: "2-rev", projectIds: ["project_2"] },
      onConfirm,
    })
    await fireEvent.click(screen.getByRole("button", { name: "Save changes" }))
    expect(onConfirm).toHaveBeenCalledWith({
      resourceRev: resource.revision,
      projectIds: ["project_3"],
    })
  })

  it("announces a failed save and lets the user retry", async () => {
    const onConfirm = vi.fn().mockRejectedValueOnce(new Error("Save failed"))
    render(AssignProjectModal, { resource, onConfirm })
    await selectProjects(["Finance"])
    const save = screen.getByRole("button", { name: "Save changes" })
    await fireEvent.click(save)
    expect(await screen.findByRole("alert")).toHaveTextContent("Save failed")
    await fireEvent.click(save)
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    expect(onConfirm).toHaveBeenNthCalledWith(2, {
      resourceRev: resource.revision,
      projectIds: ["project_3"],
    })
  })
})
