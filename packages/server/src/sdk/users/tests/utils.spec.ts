import { context, db, roles } from "@budibase/backend-core"
import { structures } from "@budibase/backend-core/tests"
import { sdk as proSdk } from "@budibase/pro"
import tk from "timekeeper"

import TestConfiguration from "../../../tests/utilities/TestConfiguration"
import {
  getGlobalUser,
  getRawGlobalUser,
  processUser,
} from "../../../utilities/global"
import { fetchMetadata, rawUserMetadata, syncGlobalUsers } from "../utils"

describe("syncGlobalUsers", () => {
  const config = new TestConfiguration()

  beforeAll(async () => {
    await config.init()
  })

  beforeEach(async () => {
    await config.newTenant()
    tk.reset()
  })

  afterAll(config.end)

  it("rejects a non-user global document through metadata lookup", async () => {
    await config.doInContext(config.prodWorkspaceId, async () => {
      await context.getGlobalDB().put({
        _id: "config_vuln_367_test",
        password: "private-test-password",
      })

      await expect(
        getRawGlobalUser("config_vuln_367_test")
      ).rejects.toMatchObject({
        status: 404,
      })
    })
  })

  it("strips sensitive fields from a user without workspace roles", async () => {
    const user = {
      _id: "us_example",
      tenantId: "tenant_example",
      email: "user@example.com",
      oauth2: { accessToken: "private-test-token" },
    }

    const processed = await processUser(user)

    expect(processed).not.toHaveProperty("oauth2")
  })

  it("the default user is synced", async () => {
    await config.doInContext(config.devWorkspaceId, async () => {
      await syncGlobalUsers()

      const metadata = await rawUserMetadata()
      expect(metadata).toHaveLength(1)
      expect(metadata).toEqual([
        expect.objectContaining({
          _id: db.generateUserMetadataID(config.getUser()._id!),
        }),
      ])
    })
  })

  it("stores the legacy grant in workspace metadata and exposes Creator permissions on read", async () => {
    await config.doInContext(config.devWorkspaceId, async () => {
      const user = {
        ...structures.users.user({
          _id: "us_legacy",
          tenantId: config.getTenantId(),
        }),
        builder: { global: true },
      }
      await context.getGlobalDB().put(user)
      await syncGlobalUsers()

      const id = db.generateUserMetadataID(user._id!)
      const stored = (await rawUserMetadata()).find(doc => doc._id === id)
      const mapped = (await fetchMetadata()).find(doc => doc._id === id)
      expect(stored?.builder).toEqual({ creator: true, global: true })
      expect(mapped?.builder).toEqual({ creator: true, allWorkspaces: true })
    })
  })

  it("admin and builders users are synced", async () => {
    const user1 = await config.createUser({ admin: { global: true } })
    const user2 = await config.createUser({
      admin: { global: false },
      builder: { apps: [config.getProdWorkspaceId()] },
    })
    await config.doInContext(config.devWorkspaceId, async () => {
      let metadata = await rawUserMetadata()
      expect(metadata).not.toContainEqual(
        expect.objectContaining({
          _id: db.generateUserMetadataID(user1._id!),
        })
      )
      expect(metadata).not.toContainEqual(
        expect.objectContaining({
          _id: db.generateUserMetadataID(user2._id!),
        })
      )
      await syncGlobalUsers()

      metadata = await rawUserMetadata()
      expect(metadata).toContainEqual(
        expect.objectContaining({
          _id: db.generateUserMetadataID(user1._id!),
        })
      )
      expect(metadata).toContainEqual(
        expect.objectContaining({
          _id: db.generateUserMetadataID(user2._id!),
        })
      )
    })
  })

  it("workspace users are synced", async () => {
    const initalDate = new Date()
    tk.freeze(initalDate)
    const user1 = await config.createUser({
      admin: { global: false },
      builder: {},
      roles: {
        [config.getProdWorkspaceId()]: roles.BUILTIN_ROLE_IDS.BASIC,
      },
    })
    const user2 = await config.createUser({
      admin: { global: false },
      builder: {},
    })
    await config.doInContext(config.devWorkspaceId, async () => {
      let metadata = await rawUserMetadata()
      expect(metadata).not.toContainEqual(
        expect.objectContaining({
          _id: db.generateUserMetadataID(user1._id!),
        })
      )
      expect(metadata).not.toContainEqual(
        expect.objectContaining({
          _id: db.generateUserMetadataID(user2._id!),
        })
      )

      tk.freeze(new Date(Date.now() + 1000))
      await syncGlobalUsers()

      metadata = await rawUserMetadata()
      expect(metadata).toContainEqual({
        _id: db.generateUserMetadataID(user1._id!),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),

        email: user1.email,
        firstName: user1.firstName,
        lastName: user1.lastName,
        builder: {},
        admin: { global: false },

        roleId: "BASIC",
        tableId: "ta_users",
        tenantId: config.getTenantId(),
        _rev: expect.stringMatching(/^1-\w+/),
      })
      expect(metadata).not.toContainEqual(
        expect.objectContaining({
          _id: db.generateUserMetadataID(user2._id!),
        })
      )
    })
  })

  it("does not compute fullName when first and last names are empty", async () => {
    const user = await config.createUser({
      firstName: "",
      lastName: "",
      admin: { global: false },
      builder: {},
      roles: {
        [config.getProdWorkspaceId()]: roles.BUILTIN_ROLE_IDS.BASIC,
      },
    })

    await config.doInContext(config.devWorkspaceId, async () => {
      await syncGlobalUsers()

      const metadata = await fetchMetadata()
      expect(metadata).toContainEqual(
        expect.objectContaining({
          _id: db.generateUserMetadataID(user._id!),
          fullName: undefined,
        })
      )
    })
  })

  it("uses single-name computed fullName fallback when only one name part exists", async () => {
    const user = await config.createUser({
      firstName: "Only",
      lastName: "",
      admin: { global: false },
      builder: {},
      roles: {
        [config.getProdWorkspaceId()]: roles.BUILTIN_ROLE_IDS.BASIC,
      },
    })

    await config.doInContext(config.devWorkspaceId, async () => {
      await syncGlobalUsers()

      const metadata = await fetchMetadata()
      expect(metadata).toContainEqual(
        expect.objectContaining({
          _id: db.generateUserMetadataID(user._id!),
          fullName: "Only",
        })
      )
    })
  })

  it("uses single-name computed fullName fallback when only last name exists", async () => {
    const user = await config.createUser({
      firstName: "",
      lastName: "SurnameOnly",
      admin: { global: false },
      builder: {},
      roles: {
        [config.getProdWorkspaceId()]: roles.BUILTIN_ROLE_IDS.BASIC,
      },
    })

    await config.doInContext(config.devWorkspaceId, async () => {
      await syncGlobalUsers()

      const metadata = await fetchMetadata()
      expect(metadata).toContainEqual(
        expect.objectContaining({
          _id: db.generateUserMetadataID(user._id!),
          fullName: "SurnameOnly",
        })
      )
    })
  })

  it("strips SSO tokens from fetched user metadata", async () => {
    const user = await config.createUser(
      structures.users.ssoUser({
        user: {
          _id: "us_sso_tokens_fetch",
          admin: { global: false },
          builder: {},
          roles: {
            [config.getProdWorkspaceId()]: roles.BUILTIN_ROLE_IDS.BASIC,
          },
        },
      })
    )

    await config.doInContext(config.devWorkspaceId, async () => {
      await syncGlobalUsers()

      const metadata = await fetchMetadata()
      const found = metadata.find(
        doc => doc._id === db.generateUserMetadataID(user._id!)
      )

      expect(found).toEqual(
        expect.objectContaining({
          _id: db.generateUserMetadataID(user._id!),
          email: user.email,
        })
      )
      expect(found).toEqual(
        expect.not.objectContaining({
          oauth2: expect.anything(),
          provider: expect.anything(),
          providerType: expect.anything(),
          profile: expect.anything(),
          thirdPartyProfile: expect.anything(),
          ssoId: expect.anything(),
          forceResetPassword: expect.anything(),
        })
      )
    })
  })

  it("strips SSO tokens from single global user metadata", async () => {
    const user = await config.createUser(
      structures.users.ssoUser({
        user: {
          _id: "us_sso_tokens_single",
          admin: { global: false },
          builder: {},
          roles: {
            [config.getProdWorkspaceId()]: roles.BUILTIN_ROLE_IDS.BASIC,
          },
        },
      })
    )

    await config.doInContext(config.devWorkspaceId, async () => {
      const found = await getGlobalUser(db.generateUserMetadataID(user._id!))

      expect(found).toEqual(
        expect.objectContaining({
          _id: user._id,
          email: user.email,
        })
      )
      expect(found).toEqual(
        expect.not.objectContaining({
          oauth2: expect.anything(),
          provider: expect.anything(),
          providerType: expect.anything(),
          profile: expect.anything(),
          thirdPartyProfile: expect.anything(),
          ssoId: expect.anything(),
          forceResetPassword: expect.anything(),
        })
      )
    })
  })

  it("workspace users audit data is updated", async () => {
    tk.freeze(new Date())
    const user1 = await config.createUser({
      admin: { global: false },
      builder: {},
      roles: {
        [config.getProdWorkspaceId()]: roles.BUILTIN_ROLE_IDS.BASIC,
      },
    })
    await config.doInContext(config.devWorkspaceId, async () => {
      tk.freeze(new Date(Date.now() + 1000))
      const updatedTime = new Date()

      await syncGlobalUsers()

      tk.freeze(new Date(Date.now() + 1000))
      await config.createUser({
        ...user1,
        firstName: "updatedName",
      })
      tk.freeze(new Date(Date.now() + 1000))

      await syncGlobalUsers()

      const metadata = await rawUserMetadata()
      expect(metadata).toContainEqual(
        expect.objectContaining({
          _id: db.generateUserMetadataID(user1._id!),
          createdAt: updatedTime.toISOString(),
          updatedAt: new Date().toISOString(),
        })
      )
    })
  })

  it("computes fullName in fetchMetadata when missing from persisted metadata", async () => {
    const user = await config.createUser({
      firstName: "Jane",
      lastName: "Doe",
      admin: { global: false },
      builder: {},
      roles: {
        [config.getProdWorkspaceId()]: roles.BUILTIN_ROLE_IDS.BASIC,
      },
    })

    await config.doInContext(config.devWorkspaceId, async () => {
      const workspaceDb = context.getWorkspaceDB()
      const userMetadataId = db.generateUserMetadataID(user._id!)
      await workspaceDb.put({
        _id: userMetadataId,
        tableId: "ta_users",
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
        roleId: roles.BUILTIN_ROLE_IDS.BASIC,
      })

      const metadata = await fetchMetadata()
      const found = metadata.find(doc => doc._id === userMetadataId)
      expect(found?.fullName).toEqual("Jane Doe")
    })
  })

  it("strips SSO tokens from persisted metadata in fetchMetadata", async () => {
    const user = await config.createUser({
      firstName: "Persisted",
      lastName: "Token",
      admin: { global: false },
      builder: {},
      roles: {
        [config.getProdWorkspaceId()]: roles.BUILTIN_ROLE_IDS.BASIC,
      },
    })

    await config.doInContext(config.devWorkspaceId, async () => {
      const workspaceDb = context.getWorkspaceDB()
      const userMetadataId = db.generateUserMetadataID(user._id!)
      await workspaceDb.put({
        _id: userMetadataId,
        tableId: "ta_users",
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
        roleId: roles.BUILTIN_ROLE_IDS.BASIC,
        oauth2: { accessToken: "access", refreshToken: "refresh" },
        provider: "google",
        providerType: "google",
        profile: { displayName: "Persisted Token" },
        thirdPartyProfile: { id: "external" },
        ssoId: "sso-user",
        forceResetPassword: false,
      })

      const metadata = await fetchMetadata()
      const found = metadata.find(doc => doc._id === userMetadataId)

      for (const field of [
        "oauth2",
        "provider",
        "providerType",
        "profile",
        "thirdPartyProfile",
        "ssoId",
        "forceResetPassword",
      ]) {
        expect(found).not.toHaveProperty(field)
      }
    })
  })

  it("removes stale SSO tokens from persisted metadata during sync", async () => {
    const user = await config.createUser({
      admin: { global: false },
      builder: {},
      roles: {
        [config.getProdWorkspaceId()]: roles.BUILTIN_ROLE_IDS.BASIC,
      },
    })

    await config.doInContext(config.devWorkspaceId, async () => {
      const workspaceDb = context.getWorkspaceDB()
      const userMetadataId = db.generateUserMetadataID(user._id!)
      await workspaceDb.put({
        _id: userMetadataId,
        tableId: "ta_users",
        email: user.email,
        roleId: roles.BUILTIN_ROLE_IDS.BASIC,
        oauth2: { accessToken: "access", refreshToken: "refresh" },
        provider: "google",
        providerType: "google",
        profile: { displayName: "Persisted Token" },
        thirdPartyProfile: { id: "external" },
        ssoId: "sso-user",
        forceResetPassword: false,
      })

      await syncGlobalUsers()

      const stored = await workspaceDb.get(userMetadataId)
      expect(stored).toEqual(
        expect.not.objectContaining({
          oauth2: expect.anything(),
          provider: expect.anything(),
          providerType: expect.anything(),
          profile: expect.anything(),
          thirdPartyProfile: expect.anything(),
          ssoId: expect.anything(),
          forceResetPassword: expect.anything(),
        })
      )
    })
  })

  it("workspace users are not synced if not specified", async () => {
    const user = await config.createUser({
      admin: { global: false },
      builder: {},
    })
    await config.doInContext(config.devWorkspaceId, async () => {
      await syncGlobalUsers()

      const metadata = await rawUserMetadata()
      expect(metadata).not.toContainEqual(
        expect.objectContaining({
          _id: db.generateUserMetadataID(user._id!),
        })
      )
    })
  })

  it("workspace users are added when group is assigned to workspace", async () => {
    await config.doInTenant(async () => {
      const group = await proSdk.groups.save(structures.userGroups.userGroup())
      const user1 = await config.createUser({
        admin: { global: false },
        builder: {},
      })
      const user2 = await config.createUser({
        admin: { global: false },
        builder: {},
      })
      await proSdk.groups.addUsers(group.id, [user1._id!, user2._id!])

      await config.doInContext(config.devWorkspaceId, async () => {
        await syncGlobalUsers()
        expect(await rawUserMetadata()).toHaveLength(1)

        await proSdk.groups.updateGroupApps(group.id, {
          appsToAdd: [
            {
              appId: config.prodWorkspaceId!,
              roleId: roles.BUILTIN_ROLE_IDS.BASIC,
            },
          ],
        })
        await syncGlobalUsers()

        const metadata = await rawUserMetadata()

        expect(metadata).toHaveLength(2 + 1) // ADMIN user created in test bootstrap still in the application
        expect(metadata).toContainEqual(
          expect.objectContaining({
            _id: db.generateUserMetadataID(user1._id!),
          })
        )
        expect(metadata).toContainEqual(
          expect.objectContaining({
            _id: db.generateUserMetadataID(user2._id!),
          })
        )
      })
    })
  })

  it("workspace users are removed when workspace is removed from user group", async () => {
    await config.doInTenant(async () => {
      const group = await proSdk.groups.save(structures.userGroups.userGroup())
      const user1 = await config.createUser({
        admin: { global: false },
        builder: {},
      })
      const user2 = await config.createUser({
        admin: { global: false },
        builder: {},
      })
      await proSdk.groups.updateGroupApps(group.id, {
        appsToAdd: [
          {
            appId: config.prodWorkspaceId!,
            roleId: roles.BUILTIN_ROLE_IDS.BASIC,
          },
        ],
      })
      await proSdk.groups.addUsers(group.id, [user1._id!, user2._id!])

      await config.doInContext(config.devWorkspaceId, async () => {
        await syncGlobalUsers()
        expect(await rawUserMetadata()).toHaveLength(3)

        await proSdk.groups.updateGroupApps(group.id, {
          appsToRemove: [{ appId: config.prodWorkspaceId! }],
        })
        await syncGlobalUsers()

        const metadata = await rawUserMetadata()
        expect(metadata).toHaveLength(1) // ADMIN user created in test bootstrap still in the application
      })
    })
  })
})
