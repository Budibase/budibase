import { User } from "@budibase/types"
import { structures } from "../../../tests"
import { DBTestConfiguration } from "../../../tests/extra"
import { createCode, getCode } from "../../cache/invite"
import { getUser } from "../../cache/user"
import { getGlobalDB } from "../../context"
import { getDB } from "../../db/db"
import { isBuilder } from "../utils"

const config = new DBTestConfiguration()

describe("legacy Developer migration", () => {
  beforeEach(() => {
    config.newTenant()
  })

  it("grants existing Developers all-workspace access and scopes pending invites", async () => {
    await config.doInTenant(async () => {
      const db = getGlobalDB()
      const tenantId = config.getTenantId()
      const existing = `app_${tenantId}_existing`
      const unpublished = `app_${tenantId}_unpublished`
      await Promise.all([
        getDB(existing).put({ _id: "test_workspace" }),
        getDB(`app_dev_${tenantId}_existing`).put({ _id: "test_workspace" }),
        getDB(`app_dev_${tenantId}_unpublished`).put({ _id: "test_workspace" }),
      ])
      const developer = {
        ...structures.users.user({ _id: "us_developer", tenantId }),
        builder: { global: true },
      }
      const admin = {
        ...structures.users.adminUser({ _id: "us_admin", tenantId }),
        builder: { global: true },
      }

      await db.bulkDocs([developer, admin])
      const code = await createCode("invite@example.com", {
        builder: { global: true },
      })

      await getUser({ userId: "us_admin", tenantId })
      const migrated = await db.get<User>("us_developer")
      const migratedAdmin = await db.get<User>("us_admin")
      const invite = await getCode(code)
      const workspaceIds = expect.arrayContaining([existing, unpublished])

      expect(migrated).toMatchObject({
        builder: { creator: true, allWorkspaces: true },
        roles: { app_test: "admin" },
      })
      expect(migrated.builder).not.toHaveProperty("global")
      expect(isBuilder(migrated, `app_dev_${tenantId}_unpublished`)).toBe(true)
      expect(isBuilder(migrated, `app_${tenantId}_future`)).toBe(true)
      expect(isBuilder(migrated, "app_other-tenant_workspace")).toBe(false)
      expect(migratedAdmin.builder).toEqual({})
      expect(isBuilder(migratedAdmin, "app_future")).toBe(true)
      expect(invite.info).toMatchObject({
        builder: { creator: true, apps: workspaceIds },
        apps: { [existing]: "CREATOR", [unpublished]: "CREATOR" },
      })
      expect(invite.info.builder).not.toHaveProperty("global")
      expect(invite.info.builder).not.toHaveProperty("allWorkspaces")
    })
  })

  it("allows access to workspaces added after the migration", async () => {
    await config.doInTenant(async () => {
      const db = getGlobalDB()
      const tenantId = config.getTenantId()
      const developer = {
        ...structures.users.user({ _id: "us_developer", tenantId }),
        builder: { global: true },
      }
      await db.put(developer)

      await getUser({ userId: "us_developer", tenantId })
      await getDB(`app_dev_${tenantId}_future`).put({ _id: "test_workspace" })
      await getUser({ userId: "us_developer", tenantId })

      const migrated = await db.get<User>("us_developer")
      expect(migrated.builder).toEqual({ creator: true, allWorkspaces: true })
      expect(isBuilder(migrated, `app_dev_${tenantId}_future`)).toBe(true)
    })
  })
})
