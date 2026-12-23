import { fireEvent, render, screen, waitFor } from "@testing-library/svelte"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { notifications } from "@budibase/bbui"
import { Constants } from "@budibase/frontend-core"
import type { Role, User } from "@budibase/types"

const { authStore, rolesStore, usersMock } = vi.hoisted(() => {
  const createStore = <T>(initialValue: T) => {
    let value = initialValue
    const subscribers = new Set<(value: T) => void>()

    return {
      subscribe(callback: (value: T) => void) {
        callback(value)
        subscribers.add(callback)
        return () => subscribers.delete(callback)
      },
      set(nextValue: T) {
        value = nextValue
        subscribers.forEach(callback => callback(value))
      },
    }
  }

  return {
    authStore: createStore({
      user: {
        _id: "user-current",
      },
    }),
    rolesStore: createStore<Pick<Role, "_id" | "name" | "uiMetadata">[]>([]),
    usersMock: {
      get: vi.fn(),
      save: vi.fn(),
      addUserToWorkspace: vi.fn(),
      removeUserFromWorkspace: vi.fn(),
    },
  }
})

vi.mock("@budibase/bbui", async () => {
  const [
    { default: MockInput },
    { default: MockLayout },
    { default: MockModalContent },
    { default: MockSelect },
  ] = await Promise.all([
    import("@/test/mocks/MockInput.svelte"),
    import("@/test/mocks/MockLayout.svelte"),
    import("@/test/mocks/MockModalContent.svelte"),
    import("@/test/mocks/MockSelect.svelte"),
  ])

  return {
    Input: MockInput,
    Layout: MockLayout,
    Body: MockLayout,
    ModalContent: MockModalContent,
    Select: MockSelect,
    Helpers: {
      uuid: vi.fn(() => "session-id"),
    },
    keepOpen: Symbol("keepOpen"),
    notifications: {
      success: vi.fn(),
      error: vi.fn(),
    },
  }
})

vi.mock("@/stores/builder", () => ({
  roles: rolesStore,
}))

vi.mock("@/stores/portal", () => ({
  auth: authStore,
  users: usersMock,
}))

import EditWorkspaceUserModal from "./EditWorkspaceUserModal.svelte"

const buildUser = (overrides: Partial<User> = {}): User =>
  ({
    _id: "user-1",
    _rev: "rev-1",
    tenantId: "tenant-1",
    email: "user@example.com",
    firstName: "Casey",
    lastName: "Rowan",
    roles: { app_1: Constants.Roles.BASIC },
    admin: { global: false },
    builder: { global: false, creator: false, apps: [] },
    ...overrides,
  }) as User

describe("EditWorkspaceUserModal", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    authStore.set({ user: { _id: "user-current" } })
    rolesStore.set([
      {
        _id: Constants.Roles.BASIC,
        name: "Basic",
        uiMetadata: { displayName: "Basic user", color: "#111111" },
      },
      {
        _id: Constants.Roles.ADMIN,
        name: "Admin",
        uiMetadata: { displayName: "Admin user", color: "#222222" },
      },
    ])
    usersMock.get.mockResolvedValue(buildUser())
    usersMock.save.mockResolvedValue({ _rev: "rev-2" })
  })

  it("keeps synced user identity fields read-only while leaving role fields editable", () => {
    render(EditWorkspaceUserModal, {
      props: {
        user: buildUser({
          scimInfo: { isSync: true },
        }),
        workspaceId: "app_1",
      },
    })

    expect(screen.getByLabelText("Email")).toHaveAttribute("readonly")
    expect(screen.getByLabelText("First name")).toBeDisabled()
    expect(screen.getByLabelText("Last name")).toBeDisabled()
    expect(screen.getByLabelText("Direct access")).not.toBeDisabled()
  })

  it("allows non-scim users to edit identity and role fields", () => {
    render(EditWorkspaceUserModal, {
      props: {
        user: buildUser(),
        workspaceId: "app_1",
      },
    })

    expect(screen.getByLabelText("First name")).not.toBeDisabled()
    expect(screen.getByLabelText("Last name")).not.toBeDisabled()
    expect(screen.getByLabelText("Direct access")).not.toBeDisabled()
  })
  const save = () =>
    fireEvent.click(screen.getByRole("button", { name: "Save user" }))
  const chooseRole = (value: string) =>
    fireEvent.change(screen.getByLabelText("Direct access"), {
      target: { value },
    })
  const editNameAndRole = async () => {
    await fireEvent.input(screen.getByLabelText("Last name"), {
      target: { value: "West" },
    })
    await chooseRole(Constants.Roles.CREATOR)
  }

  it("preserves creator rights elsewhere when saving only a name", async () => {
    const user = buildUser({ builder: { creator: true, apps: ["app_2"] } })
    usersMock.get.mockResolvedValue(user)
    const onsaved = vi.fn()
    render(EditWorkspaceUserModal, {
      props: { user, workspaceId: "app_1", onsaved },
    })
    await fireEvent.input(screen.getByLabelText("First name"), {
      target: { value: "Sam" },
    })
    await save()
    await waitFor(() => expect(onsaved).toHaveBeenCalled())
    expect(usersMock.save).toHaveBeenCalledWith({ ...user, firstName: "Sam" })
    expect(usersMock.addUserToWorkspace).not.toHaveBeenCalled()
    expect(usersMock.removeUserFromWorkspace).not.toHaveBeenCalled()
  })

  it("assigns app Admin through the workspace endpoint alone", async () => {
    render(EditWorkspaceUserModal, {
      props: { user: buildUser(), workspaceId: "app_1" },
    })
    expect(screen.queryByText("Organisation admin")).not.toBeInTheDocument()
    await chooseRole(Constants.Roles.ADMIN)
    await save()
    await waitFor(() =>
      expect(usersMock.addUserToWorkspace).toHaveBeenCalledWith(
        "user-1",
        "ADMIN",
        "rev-1",
        "app_1"
      )
    )
    expect(usersMock.save).not.toHaveBeenCalled()
  })

  it("uses the revision from a simultaneous name change", async () => {
    render(EditWorkspaceUserModal, {
      props: { user: buildUser(), workspaceId: "app_1" },
    })
    await editNameAndRole()
    await save()
    await waitFor(() =>
      expect(usersMock.addUserToWorkspace).toHaveBeenCalledWith(
        "user-1",
        "CREATOR",
        "rev-2",
        "app_1"
      )
    )
  })

  it("stops before writing permissions if saving the profile fails", async () => {
    usersMock.save.mockRejectedValueOnce(new Error("Profile save failed"))
    const onsaved = vi.fn()
    render(EditWorkspaceUserModal, {
      props: { user: buildUser(), workspaceId: "app_1", onsaved },
    })
    await editNameAndRole()
    await save()
    await waitFor(() => expect(notifications.error).toHaveBeenCalled())
    expect(usersMock.addUserToWorkspace).not.toHaveBeenCalled()
    expect(usersMock.removeUserFromWorkspace).not.toHaveBeenCalled()
    expect(onsaved).not.toHaveBeenCalled()
    expect(screen.getByRole("button", { name: "Save user" })).toBeEnabled()
  })

  it("reports a partial save and refreshes without retrying a failed role write", async () => {
    usersMock.addUserToWorkspace.mockRejectedValueOnce(new Error("Conflict"))
    const onsaved = vi.fn()
    render(EditWorkspaceUserModal, {
      props: { user: buildUser(), workspaceId: "app_1", onsaved },
    })
    await editNameAndRole()
    await save()
    await waitFor(() => expect(onsaved).toHaveBeenCalledTimes(1))
    expect(notifications.error).toHaveBeenCalledWith(
      expect.stringMatching(/Name saved/)
    )
    expect(notifications.success).not.toHaveBeenCalled()
    expect(usersMock.save).toHaveBeenCalledTimes(1)
    expect(usersMock.addUserToWorkspace).toHaveBeenCalledExactlyOnceWith(
      "user-1",
      "CREATOR",
      "rev-2",
      "app_1"
    )
  })

  it("does not send the second write to a different workspace", async () => {
    const pending = Promise.withResolvers<{ _rev: string }>()
    usersMock.save.mockReturnValueOnce(pending.promise)
    const props = { user: buildUser(), workspaceId: "app_1" }
    const { rerender } = render(EditWorkspaceUserModal, { props })
    await editNameAndRole()
    await save()
    await waitFor(() => expect(usersMock.save).toHaveBeenCalled())
    await rerender({ ...props, workspaceId: "app_2" })
    pending.resolve({ _rev: "rev-2" })
    await waitFor(() => expect(notifications.error).toHaveBeenCalled())
    expect(usersMock.addUserToWorkspace).not.toHaveBeenCalled()
    expect(usersMock.removeUserFromWorkspace).not.toHaveBeenCalled()
    expect(notifications.success).not.toHaveBeenCalled()
  })

  it("writes once on repeated submission for a synced user, without touching identity", async () => {
    const pending = Promise.withResolvers<User>()
    usersMock.get.mockReturnValueOnce(pending.promise)
    const user = buildUser({ scimInfo: { isSync: true } })
    render(EditWorkspaceUserModal, { props: { user, workspaceId: "app_1" } })
    await chooseRole(Constants.Roles.ADMIN)
    await Promise.all([save(), save()])
    pending.resolve(user)
    await waitFor(() => expect(notifications.success).toHaveBeenCalledTimes(1))
    expect(usersMock.get).toHaveBeenCalledTimes(1)
    expect(usersMock.save).not.toHaveBeenCalled()
    expect(usersMock.addUserToWorkspace).toHaveBeenCalledExactlyOnceWith(
      "user-1",
      "ADMIN",
      "rev-1",
      "app_1"
    )
  })

  it("warns before returning to inherited access and removes only the direct assignment", async () => {
    const user = {
      ...buildUser(),
      workspaceAccess: { groups: [{ name: "Finance", role: "ADMIN" }] },
    }
    render(EditWorkspaceUserModal, { props: { user, workspaceId: "app_1" } })
    expect(screen.getByText("Finance")).toBeInTheDocument()
    expect(screen.getByText(/takes precedence/)).toBeInTheDocument()
    await chooseRole(Constants.Roles.GROUP)
    expect(screen.getByText(/more permissions/)).toBeInTheDocument()
    await save()
    await waitFor(() =>
      expect(usersMock.removeUserFromWorkspace).toHaveBeenCalledWith(
        "user-1",
        "rev-1",
        "app_1"
      )
    )
    expect(usersMock.save).not.toHaveBeenCalled()
  })

  it("explains editing rights inherited alongside a basic assignment", () => {
    const user = {
      ...buildUser(),
      workspaceAccess: { groups: [{ name: "Design", role: "CREATOR" }] },
    }
    render(EditWorkspaceUserModal, { props: { user, workspaceId: "app_1" } })
    expect(screen.getByLabelText("Direct access")).toHaveValue("BASIC")
    expect(screen.getByText(/still edit/)).toBeInTheDocument()
  })

  it("does not turn an unavailable role into Basic or offer unrelated groups", () => {
    const user = buildUser({
      userGroups: ["other"],
      roles: { app_1: "missing" },
    })
    render(EditWorkspaceUserModal, { props: { user, workspaceId: "app_1" } })
    expect(screen.queryByText("Use group access")).not.toBeInTheDocument()
    expect(
      screen.getByText(/current assignment is unavailable/)
    ).toBeInTheDocument()
    expect(screen.getByLabelText("Direct access")).not.toHaveValue("BASIC")
    expect(screen.getByRole("button", { name: "Save user" })).toBeDisabled()
  })

  it("blocks the combined save if the selected custom role disappears", async () => {
    rolesStore.set([{ _id: "reviewer", name: "Reviewer" }])
    render(EditWorkspaceUserModal, {
      props: { user: buildUser(), workspaceId: "app_1" },
    })
    await fireEvent.input(screen.getByLabelText("Last name"), {
      target: { value: "West" },
    })
    await chooseRole("reviewer")
    rolesStore.set([])
    await screen.findByText(/current assignment is unavailable/)
    expect(screen.getByRole("button", { name: "Save user" })).toBeDisabled()
  })

  it("does not overwrite a later revision", async () => {
    usersMock.get.mockResolvedValue(buildUser({ _rev: "rev-2" }))
    render(EditWorkspaceUserModal, {
      props: { user: buildUser(), workspaceId: "app_1" },
    })
    await chooseRole(Constants.Roles.ADMIN)
    await save()
    await waitFor(() =>
      expect(notifications.error).toHaveBeenCalledWith(
        expect.stringMatching(/Refresh/)
      )
    )
    expect(usersMock.addUserToWorkspace).not.toHaveBeenCalled()
    expect(usersMock.save).not.toHaveBeenCalled()
    expect(notifications.success).not.toHaveBeenCalled()
  })

  it.each([{ admin: { global: true } }, { builder: { global: true } }])(
    "keeps all-workspace access read-only for %o",
    flags => {
      render(EditWorkspaceUserModal, {
        props: { user: buildUser(flags), workspaceId: "app_1" },
      })
      expect(screen.getByText(/all workspaces/)).toBeInTheDocument()
      expect(screen.queryByLabelText("Direct access")).not.toBeInTheDocument()
    }
  )

  it("prevents self-assignment", () => {
    authStore.set({ user: { _id: "user-1" } })
    render(EditWorkspaceUserModal, {
      props: { user: buildUser(), workspaceId: "app_1" },
    })
    expect(screen.getByLabelText("Direct access")).toBeDisabled()
  })
})
