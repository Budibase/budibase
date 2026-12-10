import { describe, expect, it } from "vitest"
import { Constants } from "@budibase/frontend-core"
import type { User } from "@budibase/types"
import { shouldSyncGlobalRole, getRoleFlags } from "./roleUtils"

describe("roleUtils", () => {
  it("syncs global role for tenant admin invites when user is not already admin", () => {
    const user: User = {
      admin: { global: false },
      builder: {},
    } as User

    expect(shouldSyncGlobalRole(Constants.BudibaseRoles.Admin, user)).toBe(true)
  })

  it("does not sync global role for tenant admin invites when user is already admin", () => {
    const user: User = {
      admin: { global: true },
      builder: {},
    } as User

    expect(shouldSyncGlobalRole(Constants.BudibaseRoles.Admin, user)).toBe(
      false
    )
  })

  it.each([
    Constants.BudibaseRoles.Creator,
    Constants.BudibaseRoles.AppUser,
    Constants.BudibaseRoles.Owner,
  ])("does not sync global role for %s invites", role => {
    const user: User = {
      admin: { global: false },
      builder: {},
    } as User

    expect(shouldSyncGlobalRole(role, user)).toBe(false)
  })

  it.each([
    [Constants.BudibaseRoles.Admin, { admin: { global: true }, builder: {} }],
    [
      Constants.BudibaseRoles.Creator,
      {
        admin: { global: false },
        builder: { creator: true, apps: [] },
      },
    ],
    [
      Constants.BudibaseRoles.AppUser,
      {
        admin: { global: false },
        builder: { creator: false, apps: [] },
      },
    ],
    [Constants.BudibaseRoles.Owner, { admin: { global: true }, builder: {} }],
  ])("returns expected role flags for %s", (role, expected) => {
    expect(getRoleFlags(role)).toEqual(expected)
  })

  it("retains creator app access from the current user", () => {
    const user: User = {
      builder: { apps: ["app-a", "app-b"] },
    } as User

    expect(getRoleFlags(Constants.BudibaseRoles.Creator, user)).toEqual({
      admin: { global: false },
      builder: { creator: true, apps: ["app-a", "app-b"] },
    })
  })
})
