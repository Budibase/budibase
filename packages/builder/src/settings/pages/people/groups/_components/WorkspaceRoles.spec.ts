import { fireEvent, render, screen } from "@testing-library/svelte"
import { tick } from "svelte"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { StoreWorkspace } from "@/types"

const { getRolesForApp, addApp, addApps } = vi.hoisted(() => ({
  getRolesForApp: vi.fn(),
  addApp: vi.fn(),
  addApps: vi.fn(),
}))

vi.mock("@/api", () => ({ API: { getRolesForApp } }))
vi.mock("@/stores/portal/groups", async () => {
  const { readable } = await import("svelte/store")
  return {
    groups: {
      ...readable([{ _id: "group_1", name: "Finance" }]),
      addApp,
      addApps,
      getGroupAppIds: () => [],
    },
  }
})
vi.mock("@/stores/portal/workspaces", async () => {
  const { readable } = await import("svelte/store")
  return {
    workspacesStore: {
      ...readable({
        apps: [
          { name: "Payroll", devId: "app_1" },
          { name: "Contracts", devId: "app_2" },
        ],
      }),
      getProdWorkspaceID: (id: string) => id,
    },
  }
})
vi.mock("./GroupIcon.svelte", () => import("@/test/mocks/MockLayout.svelte"))
vi.mock("@budibase/bbui", async () => {
  const { default: Layout } = await import("@/test/mocks/MockLayout.svelte")
  const { default: ModalContent } = await import(
    "@/test/mocks/MockModalContent.svelte"
  )
  const { default: Select } = await import("@/test/mocks/MockSelect.svelte")
  return {
    Body: Layout,
    Helpers: { uuid: vi.fn(() => "session-id") },
    Layout,
    ModalContent,
    Multiselect: Select,
    Select,
    keepOpen: Symbol("keepOpen"),
    notifications: { error: vi.fn() },
  }
})

import EditWorkspaceRoleModal from "./EditWorkspaceRoleModal.svelte"
import WorkspaceAddModal from "./WorkspaceAddModal.svelte"

const props = {
  groupId: "group_1",
  openToken: 1,
  workspace: {
    ...({ name: "Finance" } as StoreWorkspace),
    prodAppId: "app_1",
    role: "reviewer",
  },
}
const basic = { _id: "BASIC", name: "Basic" }
const reviewer = { _id: "reviewer", name: "Reviewer" }
const save = () => screen.getByRole("button", { name: "Save" })

describe("group workspace roles", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("blocks saving while loading roles and after a failed request", async () => {
    const request = Promise.withResolvers()
    getRolesForApp.mockReturnValueOnce(request.promise)
    render(EditWorkspaceRoleModal, { props })
    expect(save()).toBeDisabled()

    request.reject(new Error("Unable to fetch roles"))
    await screen.findByText(/Couldn't load workspace roles/)
    expect(save()).toBeDisabled()
    expect(screen.getByLabelText("App role")).toBeDisabled()
    expect(addApp).not.toHaveBeenCalled()
  })

  it("requires an explicit replacement for a missing custom role", async () => {
    getRolesForApp.mockResolvedValueOnce({ roles: [basic] })
    render(EditWorkspaceRoleModal, { props })
    await screen.findByText(/assigned app role is unavailable/)
    expect(save()).toBeDisabled()
    const role = screen.getByLabelText("App role")
    expect(role).not.toHaveValue("BASIC")

    await fireEvent.change(role, { target: { value: "BASIC" } })
    await fireEvent.click(save())
    expect(addApp).toHaveBeenCalledWith("group_1", "app_1", "BASIC")
  })

  it("keeps the current workspace's custom role when an older request finishes", async () => {
    const earlier = Promise.withResolvers()
    getRolesForApp
      .mockReturnValueOnce(earlier.promise)
      .mockResolvedValueOnce({ roles: [basic, reviewer] })
    const { rerender } = render(EditWorkspaceRoleModal, { props })
    await rerender({
      ...props,
      workspace: { ...props.workspace, prodAppId: "app_2" },
      openToken: 2,
    })
    await screen.findByText("Reviewer")
    earlier.resolve({ roles: [basic] })
    await earlier.promise
    await tick()

    expect(screen.getByLabelText("App role")).toHaveValue("reviewer")
    await fireEvent.click(save())
    expect(addApp).toHaveBeenCalledWith("group_1", "app_2", "reviewer")
  })
})

describe("assigning a workspace to a group", () => {
  const selectWorkspaces = async (...ids: string[]) => {
    const select = screen.getByLabelText<HTMLSelectElement>("Workspaces")
    for (const option of select.options) {
      option.selected = ids.includes(option.value)
    }
    await fireEvent.change(select)
  }
  const assign = () => screen.getByRole("button", { name: "Assign" })
  const selectReviewer = async () => {
    getRolesForApp.mockResolvedValueOnce({ roles: [basic, reviewer] })
    render(WorkspaceAddModal, { props: { groupId: "group_1" } })
    await selectWorkspaces("app_1")
    await screen.findByText("Reviewer")
    await fireEvent.change(screen.getByLabelText("App role"), {
      target: { value: "reviewer" },
    })
  }
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("assigns a custom role directly without an intermediate Basic grant", async () => {
    await selectReviewer()
    await fireEvent.click(assign())
    expect(addApps).toHaveBeenCalledExactlyOnceWith(
      "group_1",
      ["app_1"],
      "reviewer"
    )
  })

  it("requires an explicit new choice before applying a role to several workspaces", async () => {
    await selectReviewer()
    await selectWorkspaces("app_1", "app_2")
    expect(assign()).toBeDisabled()
    expect(screen.queryByText("Reviewer")).not.toBeInTheDocument()
    await fireEvent.change(screen.getByLabelText("App role"), {
      target: { value: "BASIC" },
    })
    await fireEvent.click(assign())
    expect(addApps).toHaveBeenCalledExactlyOnceWith(
      "group_1",
      ["app_2", "app_1"],
      "BASIC"
    )
  })

  it("requires reselection when a different workspace reuses the same role ID", async () => {
    await selectReviewer()
    getRolesForApp.mockResolvedValueOnce({ roles: [basic, reviewer] })
    await selectWorkspaces("app_2")
    await screen.findByText(/doesn't apply here/)
    expect(assign()).toBeDisabled()
    expect(screen.getByLabelText("App role")).not.toHaveValue("reviewer")
  })

  it("blocks an app role assignment if workspace roles fail to load", async () => {
    getRolesForApp.mockRejectedValueOnce(new Error("Failed to fetch"))
    render(WorkspaceAddModal, { props: { groupId: "group_1" } })
    await selectWorkspaces("app_1")
    await screen.findByText(/Couldn't load workspace roles/)
    expect(assign()).toBeDisabled()
    expect(addApps).not.toHaveBeenCalled()
  })
})
