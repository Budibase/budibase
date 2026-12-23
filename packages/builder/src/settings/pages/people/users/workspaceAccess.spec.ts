import { describe, expect, it } from "vitest"
import { Constants } from "@budibase/frontend-core"
import type { User, UserGroup } from "@budibase/types"
import {
  getWorkspaceAssignments,
  workspaceRoleOptions,
} from "./workspaceAccess"

const user: User = {
  _id: "user_1",
  tenantId: "tenant_1",
  email: "member@example.com",
  roles: { app_1: "BASIC" },
  userGroups: ["group_1", "group_2"],
}
const group: UserGroup = {
  _id: "group_1",
  name: "Finance",
  color: "#111111",
  icon: "bank",
  roles: { app_1: "ADMIN" },
}

describe("workspace assignments", () => {
  it("keeps the direct role and all relevant group grants without ranking custom roles", () => {
    const { assignments } = getWorkspaceAssignments({
      user,
      groups: [
        {
          ...group,
          _id: "other",
          name: "Unrelated",
          builder: { apps: ["app_1"] },
        },
        group,
        {
          ...group,
          _id: "group_2",
          name: "Operations",
          roles: { app_1: "reviewer" },
        },
      ],
    })
    expect(assignments.get("app_1")).toEqual({
      direct: "BASIC",
      groups: [
        { name: "Finance", role: "ADMIN" },
        { name: "Operations", role: "reviewer" },
      ],
    })
  })

  it("includes builder-only grants and avoids double counting an editor", () => {
    const { assignments } = getWorkspaceAssignments({
      user: { ...user, builder: { apps: ["app_2"] } },
      groups: [{ ...group, builder: { apps: ["app_1", "app_3"] } }],
    })
    expect(assignments.get("app_1")?.groups).toEqual([
      { name: "Finance", role: "CREATOR" },
    ])
    expect(assignments.get("app_2")?.direct).toBe("CREATOR")
    expect(assignments.get("app_3")?.groups).toEqual([
      { name: "Finance", role: "CREATOR" },
    ])
  })

  it("flags incomplete membership data instead of attributing unrelated groups", () => {
    const result = getWorkspaceAssignments({ user, groups: [group] })
    expect(result.groupsMissing).toBe(true)
    expect(result.memberGroups).toEqual([group])
  })

  it("offers only workspace roles for a workspace invitation", () => {
    expect(workspaceRoleOptions.map(option => option.value)).toEqual([
      Constants.BudibaseRoles.Creator,
      Constants.BudibaseRoles.AppUser,
    ])
  })
})
