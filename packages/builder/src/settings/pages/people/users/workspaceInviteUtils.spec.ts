import { beforeEach, describe, expect, it, vi } from "vitest"
import { Constants } from "@budibase/frontend-core"
import type { UserGroup } from "@budibase/types"

const mocks = vi.hoisted(() => ({
  fetchUsers: vi.fn(),
  getUser: vi.fn(),
  addUserToWorkspace: vi.fn(),
  addGroupUser: vi.fn(),
}))

vi.mock("@/stores/portal/users", () => ({
  users: {
    fetch: mocks.fetchUsers,
    get: mocks.getUser,
    addUserToWorkspace: mocks.addUserToWorkspace,
  },
}))

vi.mock("@/stores/portal/groups", () => ({
  groups: {
    addUser: mocks.addGroupUser,
  },
}))

import {
  assignCreatedUsersToWorkspace,
  assignExistingUsersToGroups,
  assignExistingUsersToWorkspace,
  buildWorkspaceInvitePayload,
  getEffectiveGroupIds,
  shouldUseGroupWorkspaceRole,
} from "./workspaceInviteUtils"

describe("workspaceInviteUtils", () => {
  const workspaceId = "workspace_123"
  const defaultGroup: UserGroup = {
    _id: "group_default",
    isDefault: true,
    name: "Default",
    icon: "ri-user-line",
    color: "#000000",
    roles: { [workspaceId]: Constants.Roles.ADMIN },
  }
  const existingUser = {
    _id: "user_existing",
    _rev: "1-rev",
    email: "existing@example.com",
    userGroups: ["group_other"],
  }
  const invite = {
    email: existingUser.email,
    role: Constants.BudibaseRoles.AppUser,
    appRole: Constants.Roles.BASIC,
    password: "password",
  }

  beforeEach(() => {
    vi.clearAllMocks()
    mocks.fetchUsers.mockResolvedValue([])
    mocks.getUser.mockResolvedValue(existingUser)
    mocks.addUserToWorkspace.mockResolvedValue(undefined)
    mocks.addGroupUser.mockResolvedValue(undefined)
  })

  it("uses group workspace role for app users with basic role when default group controls the workspace", () => {
    expect(
      shouldUseGroupWorkspaceRole({
        workspaceId,
        role: Constants.BudibaseRoles.AppUser,
        appRole: Constants.Roles.BASIC,
        allGroups: [defaultGroup],
      })
    ).toBe(true)
  })

  it("does not use group workspace role when non-basic app role is selected", () => {
    expect(
      shouldUseGroupWorkspaceRole({
        workspaceId,
        role: Constants.BudibaseRoles.AppUser,
        appRole: Constants.Roles.ADMIN,
        selectedGroupIds: ["group_default"],
        allGroups: [defaultGroup],
      })
    ).toBe(false)
  })

  it("does not infer default-group workspace role when default fallback is disabled", () => {
    expect(
      shouldUseGroupWorkspaceRole({
        workspaceId,
        role: Constants.BudibaseRoles.AppUser,
        appRole: Constants.Roles.BASIC,
        allGroups: [defaultGroup],
        useDefaultGroupFallback: false,
      })
    ).toBe(false)
  })

  it("does not set workspace apps payload when group-managed workspace role applies", () => {
    const payload = buildWorkspaceInvitePayload(
      [
        {
          email: "group-user@example.com",
          role: Constants.BudibaseRoles.AppUser,
          appRole: Constants.Roles.BASIC,
          password: "password",
        },
      ],
      getEffectiveGroupIds([], [defaultGroup]),
      workspaceId,
      true,
      [defaultGroup]
    )

    expect(payload[0].groups).toEqual(["group_default"])
    expect(payload[0].apps).toBeUndefined()
  })

  it("sets workspace apps payload when no group controls the workspace", () => {
    const payload = buildWorkspaceInvitePayload(
      [
        {
          email: "basic-user@example.com",
          role: Constants.BudibaseRoles.AppUser,
          appRole: Constants.Roles.BASIC,
          password: "password",
        },
      ],
      [],
      workspaceId,
      true,
      []
    )

    expect(payload[0].apps).toEqual({ [workspaceId]: Constants.Roles.BASIC })
  })

  it("resolves default group id when no groups are selected", () => {
    expect(getEffectiveGroupIds([], [defaultGroup])).toEqual(["group_default"])
  })

  it("does not enrol existing accounts in the default group when assigning a workspace", async () => {
    mocks.fetchUsers.mockResolvedValue([existingUser])
    const result = await assignExistingUsersToWorkspace(
      { users: [invite], groups: [] },
      workspaceId,
      [defaultGroup]
    )

    expect(mocks.addGroupUser).not.toHaveBeenCalled()
    expect(mocks.addUserToWorkspace).toHaveBeenCalledWith(
      existingUser._id,
      Constants.Roles.BASIC,
      existingUser._rev,
      workspaceId
    )
    expect(result.failedCount).toBe(0)
  })

  it("honours an explicit group selection for existing users", async () => {
    mocks.fetchUsers.mockResolvedValue([existingUser])
    const result = await assignExistingUsersToWorkspace(
      { users: [invite], groups: ["group_default"] },
      workspaceId,
      [defaultGroup]
    )

    expect(mocks.addGroupUser).toHaveBeenCalledWith(
      "group_default",
      existingUser._id
    )
    expect(mocks.addUserToWorkspace).not.toHaveBeenCalled()
    expect(result.failedCount).toBe(0)
  })

  it.each([
    { grant: "default", group: defaultGroup },
    {
      grant: "directory-managed",
      group: {
        ...defaultGroup,
        isDefault: false,
        scimInfo: { isSync: true, externalId: "directory_1" },
      },
    },
    {
      grant: "builder-only",
      group: {
        ...defaultGroup,
        isDefault: false,
        roles: {},
        builder: { apps: [workspaceId] },
      },
    },
  ])(
    "preserves existing $grant group access without a direct Basic grant",
    async ({ group }) => {
      mocks.fetchUsers.mockResolvedValue([
        { ...existingUser, userGroups: ["group_default"] },
      ])
      const result = await assignExistingUsersToWorkspace(
        { users: [invite], groups: [] },
        workspaceId,
        [group]
      )

      expect(mocks.addGroupUser).not.toHaveBeenCalled()
      expect(mocks.addUserToWorkspace).not.toHaveBeenCalled()
      expect(result).toEqual({
        usersToInvite: [],
        addedToWorkspaceEmails: [existingUser.email],
        assignedCount: 1,
        failedCount: 0,
      })
    }
  )

  it("honours a custom role after password creation even when the default group grants access", async () => {
    const created = { _id: "user_created", email: "new@example.com" }
    mocks.getUser.mockResolvedValueOnce({ ...created, _rev: "1-new" })
    const result = await assignCreatedUsersToWorkspace(
      [created],
      [{ ...invite, email: created.email, appRole: "reviewer" }],
      workspaceId,
      ["group_default"],
      [defaultGroup]
    )

    expect(mocks.addUserToWorkspace).toHaveBeenCalledWith(
      created._id,
      "reviewer",
      "1-new",
      workspaceId
    )
    expect(result.addedToWorkspaceEmails).toEqual([created.email])
  })

  it("adds existing organisation users to selected groups they are missing", async () => {
    mocks.fetchUsers.mockResolvedValue([
      {
        _id: "user_existing",
        email: "existing@example.com",
        userGroups: ["group_existing"],
      },
    ])

    const result = await assignExistingUsersToGroups({
      groups: ["group_existing", "group_new"],
      users: [
        {
          email: "existing@example.com",
          role: Constants.BudibaseRoles.Creator,
          password: "password",
        },
        {
          email: "new@example.com",
          role: Constants.BudibaseRoles.Creator,
          password: "password",
        },
      ],
    })

    expect(mocks.addGroupUser).toHaveBeenCalledTimes(1)
    expect(mocks.addGroupUser).toHaveBeenCalledWith(
      "group_new",
      "user_existing"
    )
    expect(result).toEqual({
      newUsers: [
        {
          email: "new@example.com",
          role: Constants.BudibaseRoles.Creator,
          password: "password",
        },
      ],
      assignedCount: 1,
      failedCount: 0,
    })
  })

  it("does not re-add existing organisation users to groups they already belong to", async () => {
    mocks.fetchUsers.mockResolvedValue([
      {
        _id: "user_existing",
        email: "existing@example.com",
        userGroups: ["group_existing"],
      },
    ])

    const result = await assignExistingUsersToGroups({
      groups: ["group_existing"],
      users: [
        {
          email: "existing@example.com",
          role: Constants.BudibaseRoles.Creator,
          password: "password",
        },
      ],
    })

    expect(mocks.addGroupUser).not.toHaveBeenCalled()
    expect(result).toEqual({
      newUsers: [],
      assignedCount: 0,
      failedCount: 0,
    })
  })
})
