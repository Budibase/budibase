import { User } from "@budibase/types"
import { structures } from "../../../tests"
import { DBTestConfiguration } from "../../../tests/extra"
import { createCode, getCode } from "../../cache/invite"
import { getUser, getUsers } from "../../cache/user"
import { getGlobalDB } from "../../context"
import { getDB } from "../../db/db"
import { getUserClient } from "../../redis/init"
import { deriveUserFieldsFromInvite } from "../invites"
import {
  bulkGetGlobalUsersById,
  bulkUpdateGlobalUsers,
  getById,
} from "../users"
import { isBuilder } from "../utils"

const config = new DBTestConfiguration()

describe("legacy Developer storage mapping", () => {
  beforeEach(() => {
    config.newTenant()
  })

  it("uses the owning tenant for a pre-tenancy Developer", async () => {
    await config.doInTenant(async () => {
      const tenantId = config.getTenantId()
      const developer = {
        _id: "us_pre_tenancy",
        email: "developer@example.com",
        roles: {},
        builder: { global: true },
      }
      const { rev } = await getGlobalDB().put(developer)
      const user = await getById(developer._id)
      expect(await getGlobalDB().get(developer._id)).toEqual({
        ...developer,
        _rev: rev,
      })

      expect(user.tenantId).toBe(tenantId)
      expect(user.builder).toEqual({ creator: true, allWorkspaces: true })
      expect(isBuilder(user, `app_dev_${tenantId}_future`)).toBe(true)
      expect(isBuilder(user, "app_other-tenant_future")).toBe(false)
    })
  })

  it.each([
    { name: "end user", builder: undefined, expected: undefined },
    { name: "demoted Developer", builder: { global: false }, expected: {} },
    {
      name: "workspace builder",
      builder: { apps: ["app_one"] },
      expected: { apps: ["app_one"] },
    },
    {
      name: "scoped Creator",
      builder: { global: false, creator: true, apps: ["app_one"] },
      expected: { creator: true, apps: ["app_one"] },
    },
    {
      name: "Developer with workspace assignments",
      builder: { global: true, creator: false, apps: ["app_one"] },
      expected: { creator: true, allWorkspaces: true, apps: ["app_one"] },
    },
    { name: "unrecognised boolean flag", builder: true, expected: true },
  ])("handles $name without widening access", async ({ builder, expected }) => {
    await config.doInTenant(async () => {
      const tenantId = config.getTenantId()
      const user = {
        ...structures.users.user({ _id: `us_${tenantId}`, tenantId }),
        builder,
      }
      await getGlobalDB().put(user)

      const mapped = await getUser({ userId: user._id!, tenantId })

      expect(mapped.builder).toEqual(expected)
      expect(mapped.roles).toEqual(user.roles)
    })
  })

  it("keeps a legacy Organisation admin separate from grandfathered Creators", async () => {
    await config.doInTenant(async () => {
      const admin = {
        ...structures.users.adminUser({
          _id: "us_admin",
          tenantId: config.getTenantId(),
        }),
        builder: { global: true },
      }
      await getGlobalDB().put(admin)

      const user = await getById(admin._id!)
      expect(user.admin).toEqual({ global: true })
      expect(user.builder).toEqual({})
      expect(isBuilder(user, "app_future")).toBe(true)
    })
  })

  it("keeps the legacy grant through bulk updates and warm cache reads", async () => {
    await config.doInTenant(async () => {
      const tenantId = config.getTenantId()
      const db = getGlobalDB()
      const userId = `us_${tenantId}`
      const developer = {
        ...structures.users.user({ _id: userId, tenantId }),
        builder: { global: true, apps: ["app_assigned"] },
      }
      await db.put(developer)
      const [user] = await bulkGetGlobalUsersById([userId])
      await bulkUpdateGlobalUsers([{ ...user, firstName: "Updated" }])
      const stored = await db.get<User>(userId)
      expect(stored.builder).toEqual({
        global: true,
        creator: true,
        apps: ["app_assigned"],
      })
      await getUsers([userId])
      const client = await getUserClient()
      expect((await client.get<User>(userId))?.builder).toEqual(stored.builder)
      const cached = await getUser({ userId, tenantId })
      expect(cached.builder).toEqual({
        creator: true,
        allWorkspaces: true,
        apps: ["app_assigned"],
      })
      expect(isBuilder(cached, `app_dev_${tenantId}_future`)).toBe(true)
      expect(isBuilder(cached, "app_other-tenant_future")).toBe(false)
    })
  })

  it("leaves a pending invite intact and scopes it when accepted", async () => {
    await config.doInTenant(async () => {
      const tenantId = config.getTenantId()
      const code = await createCode("invite@example.com", {
        builder: { global: true },
      })
      const invite = await getCode(code)
      const workspace = `app_dev_${tenantId}_unpublished`
      await getDB(workspace).put({ _id: "test_workspace" })
      const fields = await deriveUserFieldsFromInvite(invite.info)
      expect(fields.builder).toEqual({
        creator: true,
        apps: [`app_${tenantId}_unpublished`],
      })
      expect(fields.roles).toEqual({
        [`app_${tenantId}_unpublished`]: "CREATOR",
      })
      expect((await getCode(code)).info.builder).toEqual({ global: true })
    })
  })
})
