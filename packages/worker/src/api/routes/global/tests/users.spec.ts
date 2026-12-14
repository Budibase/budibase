import {
  DocumentType,
  InviteUsersResponse,
  OIDCUser,
  SSOProviderType,
  prefixed,
  User,
} from "@budibase/types"
import type { Database } from "@budibase/types"
import { randomUUID } from "crypto"

import {
  accounts as _accounts,
  cache,
  constants,
  context,
  db,
  events,
  middleware,
  tenancy,
  utils,
  withEnv,
} from "@budibase/backend-core"
import { mocks as featureMocks } from "@budibase/backend-core/tests"
import { sdk as proSdk } from "@budibase/pro"
import * as userSdk from "../../../../sdk/users"
import { TestConfiguration, mocks, structures } from "../../../../tests"

jest.mock("nodemailer")
const sendMailMock = mocks.email.mock()

const accounts = jest.mocked(_accounts)

describe("/api/global/users", () => {
  const config = new TestConfiguration()

  beforeAll(async () => {
    await config.beforeAll()
  })

  afterAll(async () => {
    await config.afterAll()
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    featureMocks.licenses.useCloudFree()
    await mocks.licenses.setUsersQuota(1000)
    await mocks.licenses.setCreatorsQuota(1000)
  })

  async function createBuilderUser() {
    const saveResponse = await config.api.users.saveUser(
      structures.users.builderUser(),
      200
    )
    const { body: user } = await config.api.users.getUser(saveResponse.body._id)
    await config.login(user)
    return user
  }

  describe("POST /api/global/users/init", () => {
    let defaultTenantDB: Database
    let restoreGlobalDBName: () => void

    beforeEach(() => {
      const name = context.getGlobalDBName(structures.tenant.id())
      defaultTenantDB = db.getDB(name)
      const replacement = jest.replaceProperty(
        constants.StaticDatabases.GLOBAL,
        "name",
        name
      )
      restoreGlobalDBName = () => replacement.restore()
    })

    afterEach(async () => {
      restoreGlobalDBName()
      if (await defaultTenantDB.exists()) {
        await defaultTenantDB.destroy()
      }
    })

    it("should reject an invalid internal API key without creating a tenant database", async () => {
      await withEnv({ MULTI_TENANCY: "" }, async () => {
        config.selfHosted()
        try {
          const tenantId = structures.tenant.id()
          await config.request
            .post("/api/global/users/init")
            .set(constants.Header.API_KEY, "invalid-internal-api-key")
            .send({
              tenantId,
              email: structures.email(),
              password: "password123!",
            })
            .expect(403)

          const databaseExists = await context.doInTenant(tenantId, () =>
            context.getGlobalDB().exists()
          )
          expect(databaseExists).toBe(false)
        } finally {
          config.cloudHosted()
        }
      })
    })

    it.each(["password", "sso"])(
      "should allow tenant creation with a valid internal API key for a %s user",
      async authType => {
        const tenantId = structures.tenant.id()
        const email = structures.email()
        const password = await utils.hash("password123!")
        const isPassword = authType === "password"
        const query = isPassword
          ? "hashPassword=false"
          : "requirePassword=false"

        const response = await config.request
          .post(`/api/global/users/init?${query}`)
          .set(config.internalAPIHeaders())
          .send({
            tenantId,
            email,
            ...(isPassword ? { password } : { ssoId: "portal-sso-user" }),
          })
          .expect(200)

        const user = await context.doInTenant(tenantId, () =>
          context.getGlobalDB().get<User>(response.body._id)
        )
        expect(user).toMatchObject({
          email,
          tenantId,
          admin: { global: true },
          builder: { global: true },
          ...(isPassword ? { password } : { ssoId: "portal-sso-user" }),
        })
      }
    )

    it("should allow public single-tenant bootstrap and reject subsequent initialization", async () => {
      await withEnv({ MULTI_TENANCY: "" }, async () => {
        config.selfHosted()
        try {
          await config.request
            .post("/api/global/users/init")
            .send({
              tenantId: "default",
              email: structures.email(),
              password: "password123!",
            })
            .expect(200)
          await config.request
            .post("/api/global/users/init")
            .send({
              tenantId: "default",
              email: structures.email(),
              password: "password123!",
            })
            .expect(403)
        } finally {
          config.cloudHosted()
        }
      })
    })

    it("should reject an unauthenticated init request for a different tenant on a single-tenant deployment", async () => {
      await withEnv({ MULTI_TENANCY: "" }, async () => {
        config.selfHosted()
        try {
          const tenantId = structures.tenant.id()
          await context.doInTenant("default", () =>
            userSdk.db.createAdminUser(structures.email(), "default", {
              password: "password123!",
            })
          )

          const response = await config.request
            .post("/api/global/users/init")
            .send({
              email: structures.email(),
              password: "password123!",
              tenantId,
            })

          expect(response.status).toBe(403)
          const databaseExists = await context.doInTenant(tenantId, () =>
            context.getGlobalDB().exists()
          )
          expect(databaseExists).toBe(false)
        } finally {
          config.cloudHosted()
        }
      })
    })
  })

  describe("GET /api/global/users/invites", () => {
    let invite: { code: string; email: string }

    beforeEach(async () => {
      const email = structures.users.newEmail()
      const { code } = await config.api.users.sendUserInvite(
        sendMailMock,
        email
      )
      invite = { code: code!, email }
    })

    it("allows admins to list invitations", async () => {
      const response = await config.api.users.getUserInvites()

      expect(response.body).toEqual(
        expect.arrayContaining([expect.objectContaining(invite)])
      )
    })

    it("rejects creators", async () => {
      const user = await config.createUser({
        ...structures.users.user(),
        admin: { global: false },
        builder: { global: false, creator: true, apps: [] },
      })
      await config.createSession(user)

      const response = await config.withUser(user, () =>
        config.api.users.getUserInvites({ status: 403 })
      )

      expect(response.body.message).toBe("Admin user only endpoint.")
    })

    it("rejects basic users", async () => {
      const user = await config.createUser(structures.users.user())
      await config.createSession(user)

      const response = await config.withUser(user, () =>
        config.api.users.getUserInvites({ status: 403 })
      )

      expect(response.body.message).toBe("Admin user only endpoint.")
    })
  })

  describe("POST /api/global/users/invite", () => {
    it("should be able to generate an invitation", async () => {
      const email = structures.users.newEmail()
      const { code, res } = await config.api.users.sendUserInvite(
        sendMailMock,
        email
      )

      expect(res.body?.message).toBe("Invitation has been sent.")
      expect(res.body?.unsuccessful.length).toBe(0)
      expect(res.body?.successful.length).toBe(1)
      expect(res.body?.successful[0].email).toBe(email)

      expect(sendMailMock).toHaveBeenCalled()
      expect(code).toBeDefined()
      expect(events.user.invited).toHaveBeenCalledTimes(1)
    })

    it("should not be able to generate an invitation for existing user", async () => {
      const { code, res } = await config.api.users.sendUserInvite(
        sendMailMock,
        config.user!.email,
        400
      )

      expect(res.body.message).toBe(`Unavailable`)
      expect(sendMailMock).toHaveBeenCalledTimes(0)
      expect(code).toBeUndefined()
      expect(events.user.invited).toHaveBeenCalledTimes(0)
    })

    it("should not invite the same user twice", async () => {
      const email = structures.users.newEmail()
      await config.api.users.sendUserInvite(sendMailMock, email)

      jest.clearAllMocks()

      const { code, res } = await config.api.users.sendUserInvite(
        sendMailMock,
        email,
        400
      )

      expect(res.body.message).toBe(`Unavailable`)
      expect(sendMailMock).toHaveBeenCalledTimes(0)
      expect(code).toBeUndefined()
      expect(events.user.invited).toHaveBeenCalledTimes(0)
    })

    it("should not invite the same user twice when email casing differs", async () => {
      const email = structures.users.newEmail().toLowerCase()
      await config.api.users.sendUserInvite(sendMailMock, email)

      jest.clearAllMocks()

      const { code, res } = await config.api.users.sendUserInvite(
        sendMailMock,
        email.toUpperCase(),
        400
      )

      expect(res.body.message).toBe(`Unavailable`)
      expect(sendMailMock).toHaveBeenCalledTimes(0)
      expect(code).toBeUndefined()
      expect(events.user.invited).toHaveBeenCalledTimes(0)
    })

    it("should not allow creator users to access single invite endpoint", async () => {
      const user = await createBuilderUser()

      const { res } = await config.withUser(user, () =>
        config.api.users.sendUserInvite(
          sendMailMock,
          structures.users.newEmail(),
          403
        )
      )
      expect(res.body.message).toBe("Admin user only endpoint.")
    })

    it("should be able to create new user from invite", async () => {
      const email = structures.users.newEmail()
      const { code } = await config.api.users.sendUserInvite(
        sendMailMock,
        email
      )

      const res = await config.api.users.acceptInvite(code)

      expect(res.body._id).toBeDefined()
      const user = await config.getUser(email)
      expect(user).toBeDefined()
      expect(user!._id).toEqual(res.body._id)
      expect(events.user.inviteAccepted).toHaveBeenCalledTimes(1)
      expect(events.user.inviteAccepted).toHaveBeenCalledWith(user)
    })
  })

  describe("POST /api/global/users/invite/:code/:role", () => {
    it("does not let a workspace builder grant creator permissions through an invite", async () => {
      const { code } = await config.api.users.sendUserInvite(
        sendMailMock,
        structures.users.newEmail()
      )
      const appId = "app_allowed_123"
      const builderUser = await config.createUser({
        ...structures.users.user(),
        builder: { global: false, apps: [appId] },
        admin: { global: false },
      })

      await config.login(builderUser)
      await config.withUser(builderUser, () =>
        config.withApp(appId, () =>
          config.api.users.addWorkspaceIdToInvite(code, "CREATOR", 403)
        )
      )

      const invite = await cache.invite.getCode(code, config.getTenantId())
      expect(invite.info.apps?.[appId]).toBeUndefined()
    })

    it("should be able to add workspace id to invite", async () => {
      const email = structures.users.newEmail()
      const { code } = await config.api.users.sendUserInvite(
        sendMailMock,
        email
      )
      const appId = "app_123456789"
      const role = "BASIC"

      const res = await config.withApp(appId, () =>
        config.api.users.addWorkspaceIdToInvite(code, role)
      )

      expect(res.body.info.apps).toBeDefined()
      expect(res.body.info.apps[appId]).toBe(role)
    })

    it("should handle invalid invite code", async () => {
      const appId = "app_123456789"
      const role = "BASIC"

      await config.withApp(appId, () =>
        config.api.users.addWorkspaceIdToInvite("invalid_code", role, 400)
      )
    })

    it("should not allow builders to edit invites for apps they don't have access to", async () => {
      const { code } = await config.api.users.sendUserInvite(
        sendMailMock,
        structures.users.newEmail()
      )

      // Create a builder user with access to another app
      const builderUser = await config.createUser({
        ...structures.users.user(),
        builder: {
          global: false,
          apps: ["app_allowed_123"],
        },
        admin: { global: false },
      })

      await config.withUser(builderUser, () =>
        config.withApp("app_no_access", () =>
          config.api.users.addWorkspaceIdToInvite(code, "BASIC", 403)
        )
      )
    })

    it("should allow builders to edit invites for apps they have access to", async () => {
      const { code } = await config.api.users.sendUserInvite(
        sendMailMock,
        structures.users.newEmail()
      )
      const appId = "app_allowed_123"
      const role = "BASIC"

      // Create a builder user with access to the specific app
      const builderUser = await config.createUser({
        ...structures.users.user(),
        builder: {
          global: false,
          apps: [appId], // Has access to this specific app
        },
        admin: { global: false },
      })

      await config.login(builderUser)
      const res = await config.withUser(builderUser, () =>
        config.withApp(appId, () =>
          config.api.users.addWorkspaceIdToInvite(code, role, 200)
        )
      )
      expect(res.body.info.apps[appId]).toBe(role)
    })

    it("should not allow builders to edit invites for any app", async () => {
      const { code } = await config.api.users.sendUserInvite(
        sendMailMock,
        structures.users.newEmail()
      )
      const appId = "app_any_123"
      const role = "BASIC"

      // Create a global builder user
      const builderUser = await config.createUser({
        ...structures.users.user(),
        builder: {
          global: true,
        },
        admin: { global: false },
      })

      await config.login(builderUser)
      await config.withUser(builderUser, async () =>
        config.withApp(appId, () =>
          config.api.users.addWorkspaceIdToInvite(code, role, 403)
        )
      )
    })
  })

  describe("DELETE /api/global/users/invite/:code", () => {
    it("should be able to remove workspace id from invite", async () => {
      const email = structures.users.newEmail()
      const { code } = await config.api.users.sendUserInvite(
        sendMailMock,
        email
      )
      const appId = "app_123456789"
      const role = "BASIC"

      // First add the workspace
      await config.withApp(appId, () =>
        config.api.users.addWorkspaceIdToInvite(code, role)
      )

      // Then remove it
      const res = await config.withApp(appId, () =>
        config.api.users.removeWorkspaceIdFromInvite(code)
      )

      expect(res.body.info.apps).toBeDefined()
      expect(res.body.info.apps[appId]).toBeUndefined()
    })

    it("should handle removing non-existent workspace id", async () => {
      const email = structures.users.newEmail()
      const { code } = await config.api.users.sendUserInvite(
        sendMailMock,
        email
      )
      const appId = "app_nonexistent"

      const res = await config.withApp(appId, () =>
        config.api.users.removeWorkspaceIdFromInvite(code)
      )

      expect(res.body.info.apps).toBeDefined()
      expect(res.body.info.apps[appId]).toBeUndefined()
    })

    it("should handle invalid invite code", async () => {
      const appId = "app_123456789"

      await config.withApp(appId, () =>
        config.api.users.removeWorkspaceIdFromInvite("invalid_code", 400)
      )
    })

    it("should not allow builders to delete invites for apps they don't have access to", async () => {
      const { code } = await config.api.users.sendUserInvite(
        sendMailMock,
        structures.users.newEmail()
      )
      const appId = "app_no_access"
      const role = "BASIC"

      // First add the workspace as admin
      await config.withApp(appId, () =>
        config.api.users.addWorkspaceIdToInvite(code, role)
      )

      // Create a builder user with specific app access
      const builderUser = await config.createUser({
        ...structures.users.user(),
        builder: {
          global: false,
          apps: ["app_allowed_123"], // Different app than the one being tested
        },
        admin: { global: false },
      })

      await config.login(builderUser)
      await config.withUser(builderUser, () =>
        config.withApp(appId, () =>
          config.api.users.removeWorkspaceIdFromInvite(code, 403)
        )
      )
    })

    it("should allow builders to delete invites for apps they have access to", async () => {
      const { code } = await config.api.users.sendUserInvite(
        sendMailMock,
        structures.users.newEmail()
      )
      const appId = "app_allowed_456"
      const role = "BASIC"

      // First add the workspace as admin
      await config.withApp(appId, () =>
        config.api.users.addWorkspaceIdToInvite(code, role)
      )

      // Create a builder user with access to the specific app
      const builderUser = await config.createUser({
        ...structures.users.user(),
        builder: {
          global: false,
          apps: [appId], // Has access to this specific app
        },
        admin: { global: false },
      })

      await config.login(builderUser)
      const res = await config.withUser(builderUser, () =>
        config.withApp(appId, () =>
          config.api.users.removeWorkspaceIdFromInvite(code, 200)
        )
      )
      expect(res.body.info.apps[appId]).toBeUndefined()
    })
  })

  describe("POST /api/global/users/multi/invite", () => {
    it("should be able to generate an invitation", async () => {
      const newUserInvite = () => ({
        email: structures.users.newEmail(),
        userInfo: {},
      })
      const request = [newUserInvite(), newUserInvite()]

      const res = await config.api.users.sendMultiUserInvite(request)

      const body = res.body as InviteUsersResponse
      expect(body.successful.length).toBe(2)
      expect(body.unsuccessful.length).toBe(0)
      expect(sendMailMock).toHaveBeenCalledTimes(2)
      expect(events.user.invited).toHaveBeenCalledTimes(2)
    })

    it("should persist invited creator app access when accepting the invite", async () => {
      const email = structures.users.newEmail()
      const workspaceId = "app_creator_invite_workspace"
      const request = [
        {
          email,
          userInfo: {
            builder: { creator: true },
            apps: {
              [workspaceId]: "CREATOR",
            },
          },
        },
      ]

      await config.api.users.sendMultiUserInvite(request)

      const emailCall = sendMailMock.mock.calls[0][0]
      const code = emailCall.html
        .split("http://localhost:10000/builder/invite?code=")[1]
        .split('"')[0]
        .split("&")[0]
      await config.api.users.acceptInvite(code)

      const user = await config.getUser(email)
      expect(user?.roles?.[workspaceId]).toBe("CREATOR")
      expect(user?.builder?.creator).toBe(true)
      expect(user?.builder?.apps).toEqual([workspaceId])
    })

    it("reconciles a verified OIDC login with a pending invite regardless of email casing", async () => {
      const email = structures.users.newEmail()
      const workspaceId = "app_oidc_invite_workspace"
      const request = [
        {
          email,
          userInfo: {
            apps: { [workspaceId]: "BASIC" },
          },
        },
      ]

      await config.api.users.sendMultiUserInvite(request)

      // different casing with a verified email claim
      const uppercaseEmail = email.toUpperCase()
      const ssoUserId = `oidc-test-${randomUUID()}`
      const verify: any = middleware.oidc.buildVerifyFn(userSdk.db.save, false)

      const { err, user: loggedInUser } = await config.doInTenant(
        () =>
          new Promise<{ err: any; user: any }>(resolve => {
            verify(
              "https://issuer.example.com",
              {
                id: ssoUserId,
                _json: { email: uppercaseEmail, email_verified: true },
              } as any,
              { id: ssoUserId, emails: [] } as any,
              {} as any,
              "id-token",
              "access-token",
              "refresh-token",
              {},
              (err: any, user: any) => resolve({ err, user })
            )
          })
      )

      expect(err).toBeFalsy()
      expect(loggedInUser.email).toBe(email.toLowerCase())
      expect(loggedInUser.roles?.[workspaceId]).toBe("BASIC")

      // a single reconciled user, invite consumed
      const remainingInvites = await config.doInTenant(() =>
        cache.invite.getInviteCodes()
      )
      expect(
        remainingInvites.some(
          invite => invite.email.toLowerCase() === email.toLowerCase()
        )
      ).toBe(false)
      expect(events.user.inviteAccepted).toHaveBeenCalledWith(
        expect.objectContaining({ email: email.toLowerCase() })
      )
    })

    it("should not be able to generate an invitation for existing user", async () => {
      const request = [{ email: config.user!.email, userInfo: {} }]

      const res = await config.api.users.sendMultiUserInvite(request)

      const body = res.body as InviteUsersResponse
      expect(body.successful.length).toBe(0)
      expect(body.unsuccessful.length).toBe(1)
      expect(body.unsuccessful[0].reason).toBe("Unavailable")
      expect(sendMailMock).toHaveBeenCalledTimes(0)
      expect(events.user.invited).toHaveBeenCalledTimes(0)
    })

    it("should not be able to generate an invitation for user that has already been invited", async () => {
      const email = structures.users.newEmail()
      await config.api.users.sendUserInvite(sendMailMock, email)

      jest.clearAllMocks()

      const request = [{ email: email, userInfo: {} }]
      const res = await config.api.users.sendMultiUserInvite(request)

      const body = res.body as InviteUsersResponse
      expect(body.successful.length).toBe(0)
      expect(body.unsuccessful.length).toBe(1)
      expect(body.unsuccessful[0].reason).toBe("Unavailable")
      expect(sendMailMock).toHaveBeenCalledTimes(0)
      expect(events.user.invited).toHaveBeenCalledTimes(0)
    })

    it("should not allow creator users to access multi-invite endpoint", async () => {
      const user = await createBuilderUser()

      const request = [
        {
          email: structures.users.newEmail(),
          userInfo: { admin: { global: true } },
        },
      ]

      const res = await config.withUser(user, () =>
        config.api.users.sendMultiUserInvite(request, 403)
      )
      expect(res.body.message).toBe("Admin user only endpoint.")
    })
  })

  describe("POST /api/global/users/bulk", () => {
    it("rejects a caller-supplied ID for a new user", async () => {
      const user = structures.users.user({ _id: db.generateGlobalUserID() })

      const response = await config.api.users.bulkCreateUsers([user])

      expect(response.created?.successful).toHaveLength(0)
      expect(response.created?.unsuccessful).toEqual([
        {
          email: user.email,
          reason: "User ID cannot be supplied when creating a user",
        },
      ])
      expect(await config.getUser(user.email)).toBeUndefined()
    })

    it("should ignore users existing in the same tenant", async () => {
      const user = await config.createUser()
      jest.clearAllMocks()

      const response = await config.api.users.bulkCreateUsers([user])

      expect(response.created?.successful.length).toBe(0)
      expect(response.created?.unsuccessful.length).toBe(1)
      expect(response.created?.unsuccessful[0].email).toBe(user.email)
      expect(events.user.created).toHaveBeenCalledTimes(0)
    })

    it("should ignore users existing in other tenants", async () => {
      const user = await config.createUser()
      jest.clearAllMocks()

      await tenancy.doInTenant(config.getTenantId(), async () => {
        const response = await config.api.users.bulkCreateUsers([user])

        expect(response.created?.successful.length).toBe(0)
        expect(response.created?.unsuccessful.length).toBe(1)
        expect(response.created?.unsuccessful[0].email).toBe(user.email)
        expect(events.user.created).toHaveBeenCalledTimes(0)
      })
    })

    it("should ignore accounts using the same email", async () => {
      const account = structures.accounts.account()
      const resp = await config.api.accounts.saveMetadata(account)
      const user = structures.users.user({ email: resp.email })
      jest.clearAllMocks()

      const response = await config.api.users.bulkCreateUsers([user])

      expect(response.created?.successful.length).toBe(0)
      expect(response.created?.unsuccessful.length).toBe(1)
      expect(response.created?.unsuccessful[0].email).toBe(user.email)
      expect(events.user.created).toHaveBeenCalledTimes(0)
    })

    it("should be able to bulk create users", async () => {
      const builder = structures.users.builderUser()
      const admin = structures.users.adminUser()
      const user = structures.users.user()

      const response = await config.api.users.bulkCreateUsers([
        builder,
        admin,
        user,
      ])

      expect(response.created?.successful.length).toBe(3)
      expect(response.created?.successful[0].email).toBe(builder.email)
      expect(response.created?.successful[1].email).toBe(admin.email)
      expect(response.created?.successful[2].email).toBe(user.email)
      expect(response.created?.unsuccessful.length).toBe(0)
      expect(events.user.created).toHaveBeenCalledTimes(3)
      expect(events.user.permissionAdminAssigned).toHaveBeenCalledTimes(1)
      expect(events.user.permissionBuilderAssigned).toHaveBeenCalledTimes(2)
    })
  })

  describe("POST /api/global/users", () => {
    it("rejects a caller-supplied ID for a new user", async () => {
      const user = structures.users.user({ _id: db.generateGlobalUserID() })

      const response = await config.api.users.saveUser(user, 400)

      expect(response.body.message).toBe(
        "User ID cannot be supplied when creating a user"
      )
      expect(await config.getUser(user.email)).toBeUndefined()
    })

    it("should be able to create a basic user", async () => {
      const user = structures.users.user()

      const response = await config.api.users.saveUser(user)

      expect(response.body._id).toMatch(/^us_/)
      expect(events.user.created).toHaveBeenCalledTimes(1)
      expect(events.user.updated).not.toHaveBeenCalled()
      expect(events.user.permissionBuilderAssigned).not.toHaveBeenCalled()
      expect(events.user.permissionAdminAssigned).not.toHaveBeenCalled()
    })

    it("should be able to create an admin user", async () => {
      const user = structures.users.adminUser()

      await config.api.users.saveUser(user)

      expect(events.user.created).toHaveBeenCalledTimes(1)
      expect(events.user.updated).not.toHaveBeenCalled()
      expect(events.user.permissionBuilderAssigned).toHaveBeenCalledTimes(1)
      expect(events.user.permissionAdminAssigned).toHaveBeenCalledTimes(1)
    })

    it("should be able to create a builder user", async () => {
      const user = structures.users.builderUser()

      await config.api.users.saveUser(user)

      expect(events.user.created).toHaveBeenCalledTimes(1)
      expect(events.user.updated).not.toHaveBeenCalled()
      expect(events.user.permissionBuilderAssigned).toHaveBeenCalledTimes(1)
      expect(events.user.permissionAdminAssigned).not.toHaveBeenCalled()
    })

    it("should be able to assign app roles", async () => {
      const user = structures.users.user()
      user.roles = {
        app_123: "role1",
        app_456: "role2",
      }

      await config.api.users.saveUser(user)

      const savedUser = await config.getUser(user.email)
      expect(events.user.created).toHaveBeenCalledTimes(1)
      expect(events.user.updated).not.toHaveBeenCalled()
      expect(events.role.assigned).toHaveBeenCalledTimes(2)
      expect(events.role.assigned).toHaveBeenCalledWith(savedUser, "role1")
      expect(events.role.assigned).toHaveBeenCalledWith(savedUser, "role2")
    })

    it("should not be able to create user that exists in same tenant", async () => {
      const user = await config.createUser()
      jest.clearAllMocks()
      delete user._id
      delete user._rev

      const response = await config.api.users.saveUser(user, 400)

      expect(response.body.message).toBe(
        `Email already in use: '${user.email}'`
      )
      expect(events.user.created).toHaveBeenCalledTimes(0)
    })

    it("should not be able to create user that exists in other tenant", async () => {
      const user = await config.createUser()
      jest.clearAllMocks()

      await tenancy.doInTenant(config.getTenantId(), async () => {
        delete user._id
        const response = await config.api.users.saveUser(user, 400)

        expect(response.body.message).toBe(
          `Email already in use: '${user.email}'`
        )
        expect(events.user.created).toHaveBeenCalledTimes(0)
      })
    })

    it("should not be able to create user with the same email as an account", async () => {
      const user = structures.users.user()
      const account = structures.accounts.cloudAccount()
      accounts.getAccount.mockReturnValueOnce(Promise.resolve(account))

      const response = await config.api.users.saveUser(user, 400)

      expect(response.body.message).toBe(
        `Email already in use: '${user.email}'`
      )
      expect(events.user.created).toHaveBeenCalledTimes(0)
    })

    it("should not be able to create a user with the same email and different casing", async () => {
      const user = structures.users.user()
      await config.api.users.saveUser(user)

      user.email = user.email.toUpperCase()
      await config.api.users.saveUser(user, 400)

      expect(events.user.created).toHaveBeenCalledTimes(1)
    })

    it("should not be able to bulk create a user with the same email and different casing", async () => {
      const user = structures.users.user()
      await config.api.users.saveUser(user)

      user.email = user.email.toUpperCase()
      await config.api.users.bulkCreateUsers([user])

      expect(events.user.created).toHaveBeenCalledTimes(1)
    })

    it("should not allow a non-admin user to create a new user", async () => {
      const nonAdmin = await config.createUser(structures.users.builderUser())
      await config.createSession(nonAdmin)

      const newUser = structures.users.user()
      await config.api.users.saveUser(
        newUser,
        403,
        config.authHeaders(nonAdmin)
      )
    })
  })

  describe("POST /api/global/users (update)", () => {
    it("rejects an update if the user is deleted before persistence", async () => {
      const user = await config.createUser()
      const save = userSdk.db.save.bind(userSdk.db)
      const concurrentDelete = jest
        .spyOn(userSdk.db, "save")
        .mockImplementationOnce(async (request, options) => {
          await context.getGlobalDB().remove(user)
          return save(request, options)
        })
      try {
        const response = await config.api.users.saveUser(user, 400)
        expect(response.body.message).toBe(
          "User ID cannot be supplied when creating a user"
        )
      } finally {
        concurrentDelete.mockRestore()
      }
    })

    it("should be able to update a basic user", async () => {
      const user = await config.createUser()
      jest.clearAllMocks()

      await config.api.users.saveUser(user)

      expect(events.user.created).not.toHaveBeenCalled()
      expect(events.user.updated).toHaveBeenCalledTimes(1)
      expect(events.user.permissionBuilderAssigned).not.toHaveBeenCalled()
      expect(events.user.permissionAdminAssigned).not.toHaveBeenCalled()
      expect(events.user.passwordForceReset).not.toHaveBeenCalled()
    })

    it("should not allow a user to update their own admin/builder status", async () => {
      const user = (await config.api.users.getUser(config.user!._id!))
        .body as User
      await config.api.users.saveUser({
        ...user,
        admin: {
          global: false,
        },
        builder: {
          global: false,
        },
      })
      const userOut = (await config.api.users.getUser(user._id!)).body
      expect(userOut.admin.global).toBe(true)
      expect(userOut.builder.global).toBe(true)
    })

    it("should be able to force reset password", async () => {
      const user = await config.createUser()
      jest.clearAllMocks()

      user.forceResetPassword = true
      user.password = "tempPassword"
      await config.api.users.saveUser(user)

      expect(events.user.created).not.toHaveBeenCalled()
      expect(events.user.updated).toHaveBeenCalledTimes(1)
      expect(events.user.permissionBuilderAssigned).not.toHaveBeenCalled()
      expect(events.user.permissionAdminAssigned).not.toHaveBeenCalled()
      expect(events.user.passwordForceReset).toHaveBeenCalledTimes(1)
    })

    it("should be able to update a basic user to an admin user", async () => {
      const user = await config.createUser()
      jest.clearAllMocks()

      await config.api.users.saveUser(structures.users.adminUser(user))

      expect(events.user.created).not.toHaveBeenCalled()
      expect(events.user.updated).toHaveBeenCalledTimes(1)
      expect(events.user.permissionBuilderAssigned).toHaveBeenCalledTimes(1)
      expect(events.user.permissionAdminAssigned).toHaveBeenCalledTimes(1)
    })

    it("should be able to update a basic user to a builder user", async () => {
      const user = await config.createUser()
      jest.clearAllMocks()

      await config.api.users.saveUser(structures.users.builderUser(user))

      expect(events.user.created).not.toHaveBeenCalled()
      expect(events.user.updated).toHaveBeenCalledTimes(1)
      expect(events.user.permissionBuilderAssigned).toHaveBeenCalledTimes(1)
      expect(events.user.permissionAdminAssigned).not.toHaveBeenCalled()
    })

    it("should be able to update an admin user to a basic user", async () => {
      const user = await config.createUser(structures.users.adminUser())
      jest.clearAllMocks()
      user.admin!.global = false
      user.builder!.global = false

      await config.api.users.saveUser(user)

      expect(events.user.created).not.toHaveBeenCalled()
      expect(events.user.updated).toHaveBeenCalledTimes(1)
      expect(events.user.permissionAdminRemoved).toHaveBeenCalledTimes(1)
      expect(events.user.permissionBuilderRemoved).toHaveBeenCalledTimes(1)
    })

    it("should be able to update an builder user to a basic user", async () => {
      const user = await config.createUser(structures.users.builderUser())
      jest.clearAllMocks()
      user.builder!.global = false

      await config.api.users.saveUser(user)

      expect(events.user.created).not.toHaveBeenCalled()
      expect(events.user.updated).toHaveBeenCalledTimes(1)
      expect(events.user.permissionBuilderRemoved).toHaveBeenCalledTimes(1)
      expect(events.user.permissionAdminRemoved).not.toHaveBeenCalled()
    })

    it("should be able to assign app roles", async () => {
      const user = await config.createUser()
      jest.clearAllMocks()
      user.roles = {
        app_123: "role1",
        app_456: "role2",
      }

      await config.api.users.saveUser(user)

      const savedUser = await config.getUser(user.email)
      expect(events.user.created).not.toHaveBeenCalled()
      expect(events.user.updated).toHaveBeenCalledTimes(1)
      expect(events.role.assigned).toHaveBeenCalledTimes(2)
      expect(events.role.assigned).toHaveBeenCalledWith(savedUser, "role1")
      expect(events.role.assigned).toHaveBeenCalledWith(savedUser, "role2")
    })

    it("should be able to unassign app roles", async () => {
      let user = structures.users.user()
      user.roles = {
        app_123: "role1",
        app_456: "role2",
      }
      user = await config.createUser(user)
      jest.clearAllMocks()
      user.roles = {}

      await config.api.users.saveUser(user)

      const savedUser = await config.getUser(user.email)
      expect(events.user.created).not.toHaveBeenCalled()
      expect(events.user.updated).toHaveBeenCalledTimes(1)
      expect(events.role.unassigned).toHaveBeenCalledTimes(2)
      expect(events.role.unassigned).toHaveBeenCalledWith(savedUser, "role1")
      expect(events.role.unassigned).toHaveBeenCalledWith(savedUser, "role2")
    })

    it("should be able to update existing app roles", async () => {
      let user = structures.users.user()
      user.roles = {
        app_123: "role1",
        app_456: "role2",
      }
      user = await config.createUser(user)
      jest.clearAllMocks()
      user.roles = {
        app_123: "role1",
        app_456: "role2-edit",
      }

      await config.api.users.saveUser(user)

      const savedUser = await config.getUser(user.email)
      expect(events.user.created).not.toHaveBeenCalled()
      expect(events.user.updated).toHaveBeenCalledTimes(1)
      expect(events.role.unassigned).toHaveBeenCalledTimes(1)
      expect(events.role.unassigned).toHaveBeenCalledWith(savedUser, "role2")
      expect(events.role.assigned).toHaveBeenCalledTimes(1)
      expect(events.role.assigned).toHaveBeenCalledWith(savedUser, "role2-edit")
    })

    it("should not be able to update email address", async () => {
      const email = structures.email()
      const user = await config.createUser(structures.users.user({ email }))
      user.email = "new@example.com"

      const response = await config.api.users.saveUser(user, 400)

      const dbUser = await config.getUser(email)
      user.email = email
      expect(user).toStrictEqual(dbUser)
      expect(response.body.message).toBe("Email address cannot be changed")
    })

    it("should not allow a builder users to update an existing user", async () => {
      const existingUser = await config.createUser(structures.users.user())
      const builderUser = await config.createUser(
        structures.users.builderUser()
      )
      await config.createSession(builderUser)

      await config.api.users.saveUser(
        existingUser,
        403,
        config.authHeaders(builderUser)
      )
    })

    describe("sso users", () => {
      function createSSOUser() {
        return config.doInTenant(() => {
          const user = structures.users.ssoUser()
          return userSdk.db.save(user, { requirePassword: false })
        })
      }

      function createPasswordUser() {
        return config.doInTenant(() => {
          const user = structures.users.user()
          return userSdk.db.save(user)
        })
      }

      it("should be able to update an sso user that has no password", async () => {
        const user = await createSSOUser()
        await config.api.users.saveUser(user)
      })

      it("sso support couldn't be used by admin. It is cloud restricted and needs internal key", async () => {
        const user = await config.createUser()
        const ssoId = "fake-ssoId"
        await config.api.users
          .addSsoSupportDefaultAuth(ssoId, user.email)
          .expect("Content-Type", /json/)
          .expect(403)
      })

      it("sso support cannot be used without internal key on self-hosted", async () => {
        const user = await createPasswordUser()
        const ssoId = "fake-ssoId"
        await withEnv({ SELF_HOSTED: true }, () =>
          config.api.users
            .addSsoSupportDefaultAuth(ssoId, user.email)
            .expect(403)
        )
      })

      it("if user email doesn't exist, SSO support couldn't be added. Not found error returned", async () => {
        const ssoId = "fake-ssoId"
        const email = "fake-email@budibase.com"
        await config.api.users
          .addSsoSupportInternalAPIAuth(ssoId, email)
          .expect("Content-Type", /json/)
          .expect(404)
      })

      it("if user email exist, SSO support is added", async () => {
        const user = await createPasswordUser()
        const ssoId = "fakessoId"
        await config.api.users
          .addSsoSupportInternalAPIAuth(ssoId, user.email)
          .expect(200)
      })

      it("if user ssoId is already assigned, no change will be applied", async () => {
        const user = await createSSOUser()
        user.ssoId = "testssoId"
        await config.api.users
          .addSsoSupportInternalAPIAuth(user.ssoId, user.email)
          .expect(200)
      })
    })
  })

  describe("POST /api/global/users/bulk (delete)", () => {
    it("should not be able to bulk delete current user", async () => {
      const user = config.user!

      const response = await config.api.users.bulkDeleteUsers(
        [
          {
            userId: user._id!,
            email: "test@example.com",
          },
        ],
        400
      )

      expect(response.message).toBe("Unable to delete self.")
      expect(events.user.deleted).not.toHaveBeenCalled()
    })
  })

  describe("POST /api/global/users/search", () => {
    it.each([0, -1, 1.5])(
      "should reject an invalid pagination limit of %s",
      async limit => {
        await config.api.users.searchUsers(
          {
            workspaceId: "app_workspace_filter",
            limit,
          },
          { status: 400 }
        )
      }
    )

    it("should reject string pagination flags", async () => {
      await config.request
        .post("/api/global/users/search")
        .send({ paginate: "false" })
        .set(config.defaultHeaders())
        .expect("Content-Type", /json/)
        .expect(400)
    })

    it("should be able to search by email", async () => {
      const user = await config.createUser()
      const response = await config.api.users.searchUsers({
        query: { string: { email: user.email } },
      })
      expect(response.body.data.length).toBe(1)
      expect(response.body.data[0].email).toBe(user.email)
    })

    it("should page an empty email search in email order", async () => {
      // emails sort in the reverse of creation order, so they are unlikely to
      // match the (random) user ID order
      const prefix = structures.uuid().slice(0, 8)
      for (const letter of ["e", "d", "c", "b", "a"]) {
        await config.createUser({
          email: `${prefix}-${letter}@example.com`,
        })
      }

      const emails: string[] = []
      let bookmark: string | undefined
      do {
        const response = await config.api.users.searchUsers({
          query: { string: { email: "" } },
          bookmark,
          limit: 2,
        })
        emails.push(...response.body.data.map((user: User) => user.email))
        bookmark = response.body.hasNextPage
          ? response.body.nextPage
          : undefined
      } while (bookmark)

      const lowerEmails = emails.map(email => email.toLowerCase())
      expect(lowerEmails).toEqual([...lowerEmails].sort())
      expect(new Set(lowerEmails).size).toBe(lowerEmails.length)
      expect(emails.filter(email => email.startsWith(prefix))).toEqual(
        ["a", "b", "c", "d", "e"].map(l => `${prefix}-${l}@example.com`)
      )
    })

    it("should support fuzzy email fragments", async () => {
      const email = structures.users.newEmail()
      await config.createUser({ email })
      const fragment = email.slice(3, 12)
      const response = await config.api.users.searchUsers({
        query: { fuzzy: { email: fragment } },
      })
      expect(response.body.data.length).toBe(1)
      expect(response.body.data[0].email).toBe(email)
    })

    it("should filter by workspace access when workspaceId is provided", async () => {
      const workspaceId = "app_workspace_filter"
      const email = structures.users.newEmail()
      await config.createUser({
        email,
        roles: { [workspaceId]: "BASIC" },
      })

      const response = await config.api.users.searchUsers({
        workspaceId,
        query: { string: { email } },
      })

      expect(response.body.data.length).toBe(1)
      expect(response.body.data[0].email).toBe(email)
    })

    it("should exclude users without workspace access", async () => {
      const workspaceId = "app_workspace_filter_exclude"
      const email = structures.users.newEmail()
      await config.createUser({
        email,
        roles: { app_other: "BASIC" },
      })

      const response = await config.api.users.searchUsers({
        workspaceId,
        query: { string: { email } },
      })

      expect(response.body.data.length).toBe(0)
    })

    it("should include users with workspace access via groups", async () => {
      const workspaceId = "app_workspace_filter_group"
      const email = structures.users.newEmail()
      featureMocks.licenses.useUnlimited()
      featureMocks.licenses.useGroups()
      const group = await config.doInTenant(() =>
        proSdk.groups.save({
          ...structures.groups.UserGroup(),
          roles: { [workspaceId]: "BASIC" },
        })
      )

      await config.createUser({
        email,
        userGroups: [group.id],
      })

      const response = await config.api.users.searchUsers({
        workspaceId,
        query: { string: { email } },
      })

      expect(response.body.data.length).toBe(1)
      expect(response.body.data[0].email).toBe(email)
    })

    it("should filter users by any selected group", async () => {
      featureMocks.licenses.useUnlimited()
      featureMocks.licenses.useGroups()
      const [firstGroup, secondGroup, otherGroup] = await Promise.all(
        Array.from({ length: 3 }).map(() =>
          config.doInTenant(() =>
            proSdk.groups.save(structures.groups.UserGroup())
          )
        )
      )
      const [firstUser, secondUser, otherUser] = await Promise.all([
        config.createUser({ userGroups: [firstGroup.id] }),
        config.createUser({ userGroups: [secondGroup.id] }),
        config.createUser({ userGroups: [otherGroup.id] }),
      ])

      const response = await config.api.users.searchUsers({
        groupIds: [firstGroup.id, secondGroup.id],
        query: {
          oneOf: { _id: [firstUser._id, secondUser._id, otherUser._id] },
        },
      })

      expect(response.body.data.map((user: User) => user._id)).toEqual(
        expect.arrayContaining([firstUser._id, secondUser._id])
      )
      expect(response.body.data).toHaveLength(2)
    })

    it("does not expose SSO tokens to an app-scoped Builder searching a tenant group", async () => {
      featureMocks.licenses.useUnlimited()
      featureMocks.licenses.useGroups()
      const group = await config.doInTenant(() =>
        proSdk.groups.save(structures.groups.UserGroup())
      )
      const target = await config.createUser({ userGroups: [group.id] })
      await config.doInTenant(() =>
        context.getGlobalDB().put({
          ...target,
          provider: "example-oidc",
          providerType: SSOProviderType.OIDC,
          oauth2: {
            accessToken: "example-access-canary",
            refreshToken: "example-refresh-canary",
          },
          internalToken: "example-internal-canary",
          scimInfo: { isSync: true, accessToken: "example-scim-canary" },
        })
      )
      const builder = await config.createUser({
        builder: { global: false, apps: ["app_builder_workspace"] },
        admin: { global: false },
      })
      await config.login(builder)

      const response = await config.withUser(builder, () =>
        config.api.users.searchUsers({ groupIds: [group.id] })
      )

      expect(response.body.data).toHaveLength(1)
      expect(response.body.data[0].email).toBe(target.email)
      expect(response.body.data[0]).not.toHaveProperty("oauth2")
      expect(response.body.data[0]).not.toHaveProperty("provider")
      expect(response.body.data[0]).not.toHaveProperty("providerType")
      expect(response.body.data[0]).not.toHaveProperty("internalToken")
      expect(response.body.data[0].scimInfo).toEqual({ isSync: true })
    })

    it("should apply the selected group filter to workspace users", async () => {
      const workspaceId = "app_workspace_group_filter"
      featureMocks.licenses.useUnlimited()
      featureMocks.licenses.useGroups()
      const [selectedGroup, otherGroup] = await Promise.all([
        config.doInTenant(() =>
          proSdk.groups.save(structures.groups.UserGroup())
        ),
        config.doInTenant(() =>
          proSdk.groups.save(structures.groups.UserGroup())
        ),
      ])
      const [selectedUser, otherUser] = await Promise.all([
        config.createUser({
          roles: { [workspaceId]: "BASIC" },
          userGroups: [selectedGroup.id],
        }),
        config.createUser({
          roles: { [workspaceId]: "BASIC" },
          userGroups: [otherGroup.id],
        }),
      ])

      const response = await config.api.users.searchUsers({
        workspaceId,
        groupIds: [selectedGroup.id],
        query: { oneOf: { _id: [selectedUser._id, otherUser._id] } },
      })

      expect(response.body.data.map((user: User) => user._id)).toEqual([
        selectedUser._id,
      ])
    })

    it("should filter users by their direct workspace role", async () => {
      const workspaceId = "app_workspace_role_filter"
      const [basicUser, powerUser] = await Promise.all([
        config.createUser({ roles: { [workspaceId]: "BASIC" } }),
        config.createUser({ roles: { [workspaceId]: "POWER" } }),
      ])

      const response = await config.api.users.searchUsers({
        workspaceId,
        workspaceRoleId: "BASIC",
        query: { oneOf: { _id: [basicUser._id, powerUser._id] } },
      })

      expect(response.body.data.map((user: User) => user._id)).toEqual([
        basicUser._id,
      ])
    })

    it("should filter users by their group workspace role", async () => {
      const workspaceId = "app_workspace_group_role_filter"
      const email = structures.users.newEmail()
      featureMocks.licenses.useUnlimited()
      featureMocks.licenses.useGroups()
      const group = await config.doInTenant(() =>
        proSdk.groups.save({
          ...structures.groups.UserGroup(),
          roles: { [workspaceId]: "BASIC" },
        })
      )
      await config.createUser({ email, userGroups: [group.id] })

      const response = await config.api.users.searchUsers({
        workspaceId,
        workspaceRoleId: "BASIC",
        query: { string: { email } },
      })

      expect(response.body.data.map((user: User) => user.email)).toEqual([
        email,
      ])
    })

    it("should combine group and workspace role filters", async () => {
      const workspaceId = "app_workspace_combined_user_filter"
      featureMocks.licenses.useUnlimited()
      featureMocks.licenses.useGroups()
      const [selectedGroup, otherGroup] = await Promise.all([
        config.doInTenant(() =>
          proSdk.groups.save(structures.groups.UserGroup())
        ),
        config.doInTenant(() =>
          proSdk.groups.save(structures.groups.UserGroup())
        ),
      ])
      const [selectedUser, otherUser] = await Promise.all([
        config.createUser({
          roles: { [workspaceId]: "BASIC" },
          userGroups: [selectedGroup.id],
        }),
        config.createUser({
          roles: { [workspaceId]: "BASIC" },
          userGroups: [otherGroup.id],
        }),
      ])

      const response = await config.api.users.searchUsers({
        workspaceId,
        workspaceRoleId: "BASIC",
        groupIds: [selectedGroup.id],
        query: { oneOf: { _id: [selectedUser._id, otherUser._id] } },
      })

      expect(response.body.data.map((user: User) => user._id)).toEqual([
        selectedUser._id,
      ])
    })

    it("should require a workspace ID when filtering by workspace role", async () => {
      await config.api.users.searchUsers(
        { workspaceRoleId: "BASIC" },
        { status: 400 }
      )
    })

    it("should reject invalid group filters", async () => {
      await config.request
        .post("/api/global/users/search")
        .send({ groupIds: "group_id" })
        .set(config.defaultHeaders())
        .expect("Content-Type", /json/)
        .expect(400)

      await config.request
        .post("/api/global/users/search")
        .send({ groupIds: [123] })
        .set(config.defaultHeaders())
        .expect("Content-Type", /json/)
        .expect(400)

      await config.request
        .post("/api/global/users/search")
        .send({ groupIds: [""] })
        .set(config.defaultHeaders())
        .expect("Content-Type", /json/)
        .expect(400)
    })

    it("should reject invalid workspace role filters", async () => {
      await config.request
        .post("/api/global/users/search")
        .send({ workspaceRoleId: 123 })
        .set(config.defaultHeaders())
        .expect("Content-Type", /json/)
        .expect(400)
    })

    it("should include global admins in workspace search", async () => {
      const workspaceId = "app_workspace_filter_global_admin"
      const email = structures.users.newEmail()
      await config.createUser({
        email,
        admin: { global: true },
        builder: { global: true },
      })

      const response = await config.api.users.searchUsers({
        workspaceId,
        query: { string: { email } },
      })

      expect(response.body.data.length).toBe(1)
      expect(response.body.data[0].email).toBe(email)
    })

    it("should include all global admins in workspace search when there are more than 25", async () => {
      const workspaceId = "app_workspace_filter_global_admin_many"
      const globalAdminIds = Array.from({ length: 30 }, () =>
        db.generateGlobalUserID()
      )
      const users = globalAdminIds.map(_id =>
        structures.users.adminUser({
          _id,
          tenantId: config.getTenantId(),
          password: undefined,
        })
      )
      await config.doInTenant(() => context.getGlobalDB().bulkDocs(users))

      const response = await config.api.users.searchUsers({
        workspaceId,
        query: { oneOf: { _id: globalAdminIds } },
        limit: 100,
      })

      const returnedIds = response.body.data
        .map((user: User) => user._id)
        .filter(Boolean)
      expect(returnedIds).toHaveLength(globalAdminIds.length)
      expect(returnedIds).toEqual(expect.arrayContaining(globalAdminIds))
    })

    it("should return no users when workspaceId is empty", async () => {
      const email = structures.users.newEmail()
      await config.createUser({ email })

      const response = await config.api.users.searchUsers({
        workspaceId: "",
        query: { string: { email } },
      })

      expect(response.body.data.length).toBe(0)
      expect(response.body.hasNextPage).toBe(false)
    })

    it("should be able to search by email with numeric prefixing", async () => {
      const user = await config.createUser()
      const response = await config.api.users.searchUsers({
        query: { string: { ["999:email"]: user.email } },
      })
      expect(response.body.data.length).toBe(1)
      expect(response.body.data[0].email).toBe(user.email)
    })

    it("should be able to search by _id", async () => {
      const user = await config.createUser()
      const response = await config.api.users.searchUsers({
        query: { equal: { _id: user._id } },
      })
      expect(response.body.data.length).toBe(1)
      expect(response.body.data[0]._id).toBe(user._id)
    })

    it("should be able to search by oneOf _id", async () => {
      const [user, user2, user3] = await Promise.all([
        config.createUser(),
        config.createUser(),
        config.createUser(),
      ])
      const response = await config.api.users.searchUsers({
        query: { oneOf: { _id: [user._id, user2._id] } },
      })
      expect(response.body.data.length).toBe(2)
      const foundUserIds = response.body.data.map((user: User) => user._id)
      expect(foundUserIds).toContain(user._id)
      expect(foundUserIds).toContain(user2._id)
      expect(
        response.body.data.find((user: User) => user._id === user3._id)
      ).toBeUndefined()
    })

    it("should skip ids that no longer exist when searching by oneOf _id", async () => {
      const [user, user2] = await Promise.all([
        config.createUser(),
        config.createUser(),
      ])
      const response = await config.api.users.searchUsers({
        query: {
          oneOf: {
            _id: [
              user._id,
              `${prefixed(DocumentType.USER)}does_not_exist`,
              user2._id,
            ],
          },
        },
      })
      expect(response.body.data.map((user: User) => user._id)).toEqual([
        user._id,
        user2._id,
      ])
    })

    it("should skip ids that no longer exist for a non-builder", async () => {
      const [user, basicUser] = await Promise.all([
        config.createUser(),
        config.createUser({
          builder: { global: false },
          admin: { global: false },
        }),
      ])
      await config.login(basicUser)
      const response = await config.withUser(basicUser, () =>
        config.api.users.searchUsers({
          query: {
            oneOf: {
              _id: [user._id, `${prefixed(DocumentType.USER)}does_not_exist`],
            },
          },
        })
      )
      expect(response.body.data.map((user: User) => user._id)).toEqual([
        user._id,
      ])
    })

    it("should be able to search by _id with numeric prefixing", async () => {
      const user = await config.createUser()
      const response = await config.api.users.searchUsers({
        query: { equal: { ["1:_id"]: user._id } },
      })
      expect(response.body.data.length).toBe(1)
      expect(response.body.data[0]._id).toBe(user._id)
    })

    it("should throw an error when using multiple filters on the same field", async () => {
      const user = await config.createUser()
      await config.api.users.searchUsers(
        {
          query: {
            string: {
              ["1:email"]: user.email,
              ["2:email"]: "something else",
            },
          },
        },
        { status: 400 }
      )
    })

    it("should throw an error when using multiple filters on the same field without prefixes", async () => {
      const user = await config.createUser()
      await config.api.users.searchUsers(
        {
          query: {
            string: {
              ["_id"]: user.email,
              ["999:_id"]: "something else",
            },
          },
        },
        { status: 400 }
      )
    })

    it("should throw an error when unimplemented options used", async () => {
      const user = await config.createUser()
      await config.api.users.searchUsers(
        {
          query: { equal: { firstName: user.firstName } },
        },
        { status: 400 }
      )
    })

    it("should throw an error if public query performed", async () => {
      await config.api.users.searchUsers({}, { status: 403, noHeaders: true })
    })

    it("should throw an error if a public route is injected in the query string", async () => {
      await config.request
        .post("/api/global/users/search?x=/api/system/status")
        .send({})
        .expect("Content-Type", /json/)
        .expect(403)
    })

    it("should be able to search using logical conditions", async () => {
      const user = await config.createUser()
      const response = await config.api.users.searchUsers({
        query: {
          $and: {
            conditions: [
              {
                $and: {
                  conditions: [{ string: { email: user.email } }],
                },
              },
            ],
          },
        },
      })
      expect(response.body.data.length).toBe(1)
      expect(response.body.data[0].email).toBe(user.email)
    })

    it("should strip users if accessing as an end user", async () => {
      const user = await config.createUser({
        admin: { global: false },
        builder: { global: false },
      })
      const response = await config.api.users.searchUsers(
        {
          query: {},
        },
        { useHeaders: await config.login(user) }
      )
      for (let user of response.body.data) {
        expect(user.roles).toBeUndefined()
        expect(user.builder).toBeUndefined()
        expect(user.admin).toBeUndefined()
      }
    })
  })

  describe("GET /api/global/users/tenant/:id", () => {
    it("should reject unauthenticated access", async () => {
      await config.request
        .get(
          `/api/global/users/tenant/${encodeURIComponent(config.user!.email)}`
        )
        .expect("Content-Type", /json/)
        .expect(403)
    })

    it("should allow internal api access", async () => {
      const response = await config.request
        .get(
          `/api/global/users/tenant/${encodeURIComponent(config.user!.email)}`
        )
        .set(config.internalAPIHeaders())
        .expect("Content-Type", /json/)
        .expect(200)

      expect(response.body._id).toBe(config.user!.email)
      expect(response.body.tenantId).toBe(config.user!.tenantId)
      expect(response.body.userId).toBe(config.user!._id)
    })
  })

  describe("POST /api/global/users/:userId/workspace-invite", () => {
    let workspaceId: string
    const request = {
      groupIds: [],
      promoteToAdmin: false,
      role: "BASIC",
      sendEmail: true,
    }

    beforeEach(async () => {
      workspaceId = db.generateWorkspaceID(config.getTenantId())
      await config.saveSmtpConfig()
      await config.doInTenant(() =>
        db.getDB(workspaceId).put({
          _id: DocumentType.WORKSPACE_METADATA,
          name: "Sales & Support",
          url: "/sales",
        })
      )
    })

    afterEach(async () => {
      await db.getDB(workspaceId).destroy()
    })

    it("emails an existing user once with the inviter, workspace and published link", async () => {
      await db.getDB(workspaceId).put(
        structures.workspaceApps.workspaceApp({
          _id: "workspace_app_invite",
          url: "/invite-check",
        })
      )
      const user = await config.createUser()
      await config.withApp(workspaceId, async () => {
        await config.api.users.inviteUserToWorkspace({
          ...request,
          userId: user._id!,
        })
        await config.api.users.inviteUserToWorkspace({
          ...request,
          role: "POWER",
          userId: user._id!,
        })
      })

      expect((await config.getUser(user.email)).roles[workspaceId]).toBe(
        "POWER"
      )
      expect(sendMailMock).toHaveBeenCalledTimes(1)
      expect(sendMailMock).toHaveBeenCalledWith(
        expect.objectContaining({
          to: user.email,
          subject: "You've been added to Sales & Support",
          html: expect.stringContaining(
            `${config.user!.firstName} ${config.user!.lastName} has added you`
          ),
        })
      )
      const { html } = sendMailMock.mock.calls[0][0]
      expect(html).toContain("Sales &#38; Support")
      expect(html).toContain(
        `/app/sales/invite-check?tenantId=${config.getTenantId()}`
      )
      expect(html).not.toContain("/builder/invite")
    })

    it.each([
      { disabled: false, path: "/app/sales" },
      { disabled: true, path: "/app/sales/reports" },
    ])(
      "links to $path when the default app has disabled=$disabled",
      async ({ disabled, path }) => {
        await db.getDB(workspaceId).bulkDocs([
          structures.workspaceApps.workspaceApp({
            _id: "workspace_app_a",
            url: "/reports",
          }),
          structures.workspaceApps.workspaceApp({
            _id: "workspace_app_b",
            url: "/",
            isDefault: true,
            disabled,
          }),
        ])
        const user = await config.createUser()
        await config.withApp(workspaceId, () =>
          config.api.users.inviteUserToWorkspace({
            ...request,
            userId: user._id!,
          })
        )

        expect(sendMailMock.mock.calls[0][0].html).toContain(
          `${path}?tenantId=${config.getTenantId()}`
        )
      }
    )

    it("omits the link when no published app is enabled", async () => {
      await db.getDB(workspaceId).put(
        structures.workspaceApps.workspaceApp({
          _id: "workspace_app_disabled",
          url: "/disabled",
          disabled: true,
        })
      )
      const user = await config.createUser()
      await config.withApp(workspaceId, () =>
        config.api.users.inviteUserToWorkspace({
          ...request,
          userId: user._id!,
        })
      )

      expect(sendMailMock.mock.calls[0][0].html).not.toContain("Open workspace")
    })

    it("emails a user whose new group grants workspace access", async () => {
      featureMocks.licenses.useUnlimited()
      featureMocks.licenses.useGroups()
      const user = await config.createUser()
      const group = await config.doInTenant(() =>
        proSdk.groups.save({
          ...structures.groups.UserGroup(),
          roles: { [workspaceId]: "BASIC" },
        })
      )
      await config.withApp(workspaceId, async () => {
        await config.api.users.inviteUserToWorkspace({
          ...request,
          userId: user._id!,
          role: undefined,
          groupIds: [group.id],
        })
        await config.api.users.inviteUserToWorkspace({
          ...request,
          userId: user._id!,
        })
      })
      expect((await config.getUser(user.email)).userGroups).toContain(group.id)
      expect(sendMailMock).toHaveBeenCalledTimes(1)
    })

    it.each([
      { role: "CREATOR", expectsBuilderLink: true },
      { role: "BASIC", expectsBuilderLink: false },
    ])(
      "emails a $role user added to an unpublished workspace",
      async ({ role, expectsBuilderLink }) => {
        const unpublishedId = db.generateWorkspaceID(config.getTenantId())
        const devId = db.getDevWorkspaceID(unpublishedId)
        const workspaceDb = db.getDB(devId)
        try {
          await workspaceDb.put({
            _id: DocumentType.WORKSPACE_METADATA,
            name: "Draft workspace",
            url: "/draft",
          })
          const user = await config.createUser()
          await config.withApp(devId, () =>
            config.api.users.inviteUserToWorkspace({
              ...request,
              role,
              userId: user._id!,
            })
          )
          const { html, subject } = sendMailMock.mock.calls[0][0]
          expect(subject).toBe("You've been added to Draft workspace")
          expect(html.includes(`/builder/workspace/${devId}/home`)).toBe(
            expectsBuilderLink
          )
          expect(html).not.toContain("/app/draft")
        } finally {
          await workspaceDb.destroy()
        }
      }
    )

    it.each([
      { role: "CREATOR" },
      { promoteToAdmin: true },
      { groupIds: ["group_example"] },
    ])(
      "restricts privileged workspace assignments to admins (%j)",
      async changes => {
        const user = await config.createUser()
        const builder = await config.createUser({
          builder: { apps: [workspaceId] },
        })
        await config.login(builder)
        await config.withUser(builder, () =>
          config.withApp(workspaceId, () =>
            config.api.users.inviteUserToWorkspace({
              ...request,
              ...changes,
              userId: user._id!,
              status: 403,
            })
          )
        )
        expect(
          (await config.getUser(user.email)).roles[workspaceId]
        ).toBeUndefined()
        expect(sendMailMock).not.toHaveBeenCalled()
      }
    )

    it("grants workspace access silently for password onboarding", async () => {
      const user = await config.createUser()
      await config.withApp(workspaceId, () =>
        config.api.users.inviteUserToWorkspace({
          ...request,
          userId: user._id!,
          sendEmail: false,
        })
      )
      expect((await config.getUser(user.email)).roles[workspaceId]).toBe(
        "BASIC"
      )
      expect(sendMailMock).not.toHaveBeenCalled()
    })

    it.each([
      { role: "BASIC", promoteToAdmin: false },
      { role: "ADMIN", promoteToAdmin: true },
    ])(
      "preserves independent workspace-builder access when inviting a user as $role",
      async ({ role, promoteToAdmin }) => {
        const otherWorkspaceId = db.generateWorkspaceID(config.getTenantId())
        const user = await config.createUser({
          builder: { apps: [otherWorkspaceId] },
        })
        await config.withApp(workspaceId, () =>
          config.api.users.inviteUserToWorkspace({
            ...request,
            role,
            promoteToAdmin,
            userId: user._id!,
            sendEmail: false,
          })
        )

        const updated = await config.getUser(user.email)
        expect(updated.roles[workspaceId]).toBe(role)
        expect(updated.builder?.apps).toEqual([otherWorkspaceId])
      }
    )

    it("reports a delivery failure while preserving the workspace assignment", async () => {
      const user = await config.createUser()
      sendMailMock.mockRejectedValueOnce(new Error("SMTP unavailable"))
      const { body } = await config.withApp(workspaceId, () =>
        config.api.users.inviteUserToWorkspace({
          ...request,
          userId: user._id!,
        })
      )
      expect(body.emailDeliveryFailed).toBe(true)
      expect((await config.getUser(user.email)).roles[workspaceId]).toBe(
        "BASIC"
      )
    })
  })

  describe("POST /api/global/users/:userId/permission/:role", () => {
    it("does not let a workspace builder grant creator permissions to a user", async () => {
      const workspaceId = "app_allowed_123"
      const targetUser = await config.createUser()
      const builderUser = await config.createUser({
        ...structures.users.user(),
        builder: { global: false, apps: [workspaceId] },
        admin: { global: false },
      })

      await config.login(builderUser)
      await config.withUser(builderUser, () =>
        config.withApp(workspaceId, () =>
          config.api.users.addUserToWorkspace(
            targetUser._id!,
            targetUser._rev!,
            "CREATOR",
            403
          )
        )
      )

      const user = await config.getUser(targetUser.email)
      expect(user.roles?.[workspaceId]).toBeUndefined()
      expect(user.builder?.creator).toBeUndefined()
    })

    it("should assign CREATOR role and set builder properties", async () => {
      const user = await config.createUser()
      const workspaceId = "app_123456789"

      await config.withApp(workspaceId, () =>
        config.api.users.addUserToWorkspace(user._id!, user._rev!, "CREATOR")
      )

      const updatedUser = await config.getUser(user.email)
      expect(updatedUser.roles[workspaceId]).toBe("CREATOR")
      expect(updatedUser.builder?.creator).toBe(true)
      expect(updatedUser.builder?.apps).toEqual([workspaceId])
    })

    it("derives builder access from an existing creator role when assigning another workspace", async () => {
      const creatorWorkspaceId = "app_creator"
      const user = await config.createUser({
        roles: { [creatorWorkspaceId]: "CREATOR" },
      })
      await config.withApp("app_other", () =>
        config.api.users.addUserToWorkspace(user._id!, user._rev!, "BASIC")
      )

      const updatedUser = await config.getUser(user.email)
      expect(updatedUser.builder?.creator).toBe(true)
      expect(updatedUser.builder?.apps).toEqual([creatorWorkspaceId])
    })

    it("should keep builder creator flag when assigning non-CREATOR roles", async () => {
      const builderUser = await config.createUser({
        builder: {
          creator: true,
        },
      })
      const workspaceId = "app_creator_preserve"

      const res = await config.withApp(workspaceId, () =>
        config.api.users.addUserToWorkspace(
          builderUser._id!,
          builderUser._rev!,
          "BASIC"
        )
      )
      builderUser._rev = res.body._rev

      const updatedUser = await config.getUser(builderUser.email)
      expect(updatedUser.roles[workspaceId]).toBe("BASIC")
      expect(updatedUser.builder?.creator).toBe(true)
    })

    it("should keep builder creator flag when assigning CREATOR roles", async () => {
      const builderUser = await config.createUser({
        builder: {
          creator: true,
        },
      })
      const workspaceId = "app_creator_preserve"

      const res = await config.withApp(workspaceId, () =>
        config.api.users.addUserToWorkspace(
          builderUser._id!,
          builderUser._rev!,
          "CREATOR"
        )
      )
      builderUser._rev = res.body._rev

      const updatedUser = await config.getUser(builderUser.email)
      expect(updatedUser.roles[workspaceId]).toBe("CREATOR")
      expect(updatedUser.builder?.creator).toBe(true)
    })

    it("should preserve other creator and builder grants when removing a creator role", async () => {
      const builderWorkspaceId = "app_builder"
      const user = await config.createUser({
        builder: { apps: [builderWorkspaceId] },
      })
      const workspaceId1 = "app_111111111"
      const workspaceId2 = "app_222222222"

      // Assign CREATOR role to two workspaces
      let res = await config.withApp(workspaceId1, () =>
        config.api.users.addUserToWorkspace(user._id!, user._rev!, "CREATOR")
      )
      user._rev = res.body._rev
      res = await config.withApp(workspaceId2, () =>
        config.api.users.addUserToWorkspace(user._id!, user._rev!, "CREATOR")
      )
      user._rev = res.body._rev

      let updatedUser = await config.getUser(user.email)
      expect(updatedUser.roles[workspaceId1]).toBe("CREATOR")
      expect(updatedUser.roles[workspaceId2]).toBe("CREATOR")
      expect(updatedUser.builder?.creator).toBe(true)
      expect(updatedUser.builder?.apps).toEqual([
        builderWorkspaceId,
        workspaceId1,
        workspaceId2,
      ])

      // Remove from one workspace
      await config.withApp(workspaceId1, () =>
        config.api.users.removeUserFromWorkspace(user._id!, user._rev!)
      )

      updatedUser = await config.getUser(user.email)
      expect(updatedUser.roles[workspaceId1]).toBeUndefined()
      expect(updatedUser.roles[workspaceId2]).toBe("CREATOR")
      expect(updatedUser.builder?.creator).toBe(true)
      expect(updatedUser.builder?.apps).toEqual([
        builderWorkspaceId,
        workspaceId2,
      ])
    })

    it("should handle non-CREATOR role assignments without affecting builder properties", async () => {
      const user = await config.createUser()
      const workspaceId = "app_123456789"

      const res = await config.withApp(workspaceId, () =>
        config.api.users.addUserToWorkspace(user._id!, user._rev!, "BASIC")
      )

      expect(res.body._id).toBe(user._id)

      const updatedUser = await config.getUser(user.email)
      expect(updatedUser.roles[workspaceId]).toBe("BASIC")
      expect(updatedUser.builder?.creator).toBeUndefined()
      expect(updatedUser.builder?.apps).toBeUndefined()
    })

    it("should not allow non-admin users to modify workspace permissions", async () => {
      const regularUser = await config.createUser()
      const targetUser = await config.createUser()
      const workspaceId = "app_123456789"

      await config.login(regularUser)

      const res = await config.withUser(regularUser, () =>
        config.withApp(workspaceId, () =>
          config.api.users.addUserToWorkspace(
            targetUser._id!,
            targetUser._rev!,
            "CREATOR",
            403
          )
        )
      )
      expect(res.body.message).toBe(
        "Workspace Admin/Builder user only endpoint."
      )
    })
  })

  describe("DELETE /api/global/users/:userId", () => {
    it("should be able to destroy a basic user", async () => {
      const user = await config.createUser()
      jest.clearAllMocks()

      await config.api.users.deleteUser(user._id!)

      expect(events.user.deleted).toHaveBeenCalledTimes(1)
      expect(events.user.permissionBuilderRemoved).not.toHaveBeenCalled()
      expect(events.user.permissionAdminRemoved).not.toHaveBeenCalled()
    })

    it("should be able to destroy an admin user", async () => {
      const user = await config.createUser(structures.users.adminUser())
      jest.clearAllMocks()

      await config.api.users.deleteUser(user._id!)

      expect(events.user.deleted).toHaveBeenCalledTimes(1)
      expect(events.user.permissionBuilderRemoved).toHaveBeenCalledTimes(1)
      expect(events.user.permissionAdminRemoved).toHaveBeenCalledTimes(1)
    })

    it("should be able to destroy a builder user", async () => {
      const user = await config.createUser(structures.users.builderUser())
      jest.clearAllMocks()

      await config.api.users.deleteUser(user._id!)

      expect(events.user.deleted).toHaveBeenCalledTimes(1)
      expect(events.user.permissionBuilderRemoved).toHaveBeenCalledTimes(1)
      expect(events.user.permissionAdminRemoved).not.toHaveBeenCalled()
    })

    it("should not be able to destroy account owner", async () => {
      const user = await config.createUser()
      const account = structures.accounts.cloudAccount()
      accounts.getAccount.mockReturnValueOnce(Promise.resolve(account))

      const response = await config.api.users.deleteUser(user._id!, 400)

      expect(response.body.message).toBe("Account holder cannot be deleted")
    })

    it("should not be able to destroy account owner as account owner", async () => {
      const user = await config.user!
      const account = structures.accounts.cloudAccount()
      account.email = user.email
      accounts.getAccount.mockReturnValueOnce(Promise.resolve(account))

      const response = await config.api.users.deleteUser(user._id!, 400)

      expect(response.body.message).toBe("Unable to delete self.")
    })
  })

  describe("PUT /api/global/users/tenant/owner", () => {
    it("should successfully change tenant owner email for existing user", async () => {
      const originalEmail = `original-${structures.uuid()}@example.com`
      const newEmail = `new-${structures.uuid()}@example.com`
      const tenantId = config.getTenantId()

      const user = await config.doInTenant(async () => {
        return await userSdk.db.save(
          {
            email: originalEmail,
            tenantId,
          } as any,
          { requirePassword: false, isAccountHolder: true }
        )
      })

      await config.api.users.changeTenantOwnerEmail(newEmail, originalEmail, [
        tenantId,
      ])

      const updatedUser = await config.doInTenant(async () => {
        return await userSdk.db.getUser(user._id!)
      })

      expect(updatedUser).toBeDefined()
      expect(updatedUser!.email).toBe(newEmail)
    })

    it("should handle multiple tenants", async () => {
      const originalEmail = `original-${structures.uuid()}@example.com`
      const newEmail = `new-${structures.uuid()}@example.com`
      const tenant1 = config.getTenantId()
      const tenant2 = structures.tenant.id()

      const user1 = await config.doInTenant(async () => {
        return await userSdk.db.save(
          {
            email: originalEmail,
            tenantId: tenant1,
          } as any,
          { requirePassword: false, isAccountHolder: true }
        )
      })

      const user2 = await config.doInSpecificTenant(tenant2, async () => {
        return await userSdk.db.save(
          {
            email: originalEmail,
            tenantId: tenant2,
          } as any,
          { requirePassword: false, isAccountHolder: true }
        )
      })

      await config.api.users.changeTenantOwnerEmail(newEmail, originalEmail, [
        tenant1,
        tenant2,
      ])

      const updatedUser1 = await config.doInTenant(async () => {
        return await userSdk.db.getUser(user1._id!)
      })

      const updatedUser2 = await config.doInSpecificTenant(
        tenant2,
        async () => {
          return await userSdk.db.getUser(user2._id!)
        }
      )

      expect(updatedUser1).toBeDefined()
      expect(updatedUser1!.email).toBe(newEmail)
      expect(updatedUser2).toBeDefined()
      expect(updatedUser2!.email).toBe(newEmail)
    })

    it("should not fail if user doesn't exist in tenant", async () => {
      const originalEmail = `nonexistent-${structures.uuid()}@example.com`
      const newEmail = `new-${structures.uuid()}@example.com`
      const tenantId = config.getTenantId()

      await config.api.users.changeTenantOwnerEmail(newEmail, originalEmail, [
        tenantId,
      ])

      const user = await config.doInTenant(async () => {
        return await userSdk.db.getUserByEmail(newEmail)
      })

      expect(user).toBeUndefined()
    })

    it("should handle empty tenant list", async () => {
      const originalEmail = `original-${structures.uuid()}@example.com`
      const newEmail = `new-${structures.uuid()}@example.com`

      await config.api.users.changeTenantOwnerEmail(newEmail, originalEmail, [])
    })

    it("should clear all OIDC-related fields", async () => {
      const originalEmail = `original-${structures.uuid()}@example.com`
      const newEmail = `new-${structures.uuid()}@example.com`
      const tenantId = config.getTenantId()
      const profile = {}
      const provider = "oidc"
      const providerType = "oidc"
      const thirdPartyProfile = {}
      const oauth2 = {}

      await config.doInTenant(async () => {
        await userSdk.db.save(
          {
            email: originalEmail,
            tenantId,
            profile,
            provider,
            providerType,
            thirdPartyProfile,
            oauth2,
          } as any,
          { requirePassword: false, isAccountHolder: true }
        )
      })

      await config.api.users.changeTenantOwnerEmail(newEmail, originalEmail, [
        tenantId,
      ])

      const updatedUser = (await config.doInTenant(async () => {
        return await userSdk.db.getUserByEmail(newEmail)
      })) as OIDCUser

      expect(updatedUser).toBeDefined()
      expect(updatedUser!.email).toBe(newEmail)
      expect(updatedUser.profile).toBe(undefined)
      expect(updatedUser.provider).toBe(undefined)
      expect(updatedUser.providerType).toBe(undefined)
      expect(updatedUser.thirdPartyProfile).toBe(undefined)
      expect(updatedUser.oauth2).toBe(undefined)
    })

    it("should require internal API headers", async () => {
      const originalEmail = `original-${structures.uuid()}@example.com`
      const newEmail = `new-${structures.uuid()}@example.com`
      const tenantId = config.getTenantId()

      await config.request
        .put(`/api/global/users/tenant/owner`)
        .send({
          newAccountEmail: newEmail,
          originalEmail,
          tenantIds: [tenantId],
        })
        .set(config.defaultHeaders())
        .expect(403)
    })

    it("should reject authenticated users on self-hosted", async () => {
      const originalEmail = `original-${structures.uuid()}@example.com`
      const newEmail = `new-${structures.uuid()}@example.com`
      const tenantId = config.getTenantId()

      const tenantUser = await config.doInTenant(async () => {
        return await userSdk.db.save(
          structures.users.user({
            email: originalEmail,
            tenantId,
            roles: {},
          }),
          { requirePassword: false, isAccountHolder: true }
        )
      })

      config.selfHosted()
      try {
        await config.request
          .put(`/api/global/users/tenant/owner`)
          .send({
            newAccountEmail: newEmail,
            originalEmail,
            tenantIds: [tenantId],
          })
          .set(config.defaultHeaders())
          .expect(403)
      } finally {
        config.cloudHosted()
      }

      const unchangedUser = await config.doInTenant(async () => {
        return await userSdk.db.getUser(tenantUser._id!)
      })

      expect(unchangedUser!.email).toBe(originalEmail)
    })
  })
})
