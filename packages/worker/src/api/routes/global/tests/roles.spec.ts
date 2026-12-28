import { context, db, roles } from "@budibase/backend-core"
import {
  BuiltinPermissionID,
  Database,
  User,
  WithoutDocMetadata,
  Workspace,
} from "@budibase/types"
import { structures, TestConfiguration } from "../../../../tests"

jest.mock("@budibase/backend-core", () => {
  const core = jest.requireActual("@budibase/backend-core")
  return {
    ...core,
    db: {
      ...core.db,
    },
    context: {
      ...core.context,
      getWorkspaceDB: jest.fn(),
    },
  }
})

let workspaceId: string
let workspaceDb: Database
const ROLE_NAME = "newRole"

async function addAppMetadata() {
  await workspaceDb.put({
    _id: "app_metadata",
    appId: workspaceId,
    name: "New App",
    version: "version",
    url: "url",
  })
}

async function updateAppMetadata(
  update: Partial<WithoutDocMetadata<Workspace>>
) {
  const app = await workspaceDb.get("app_metadata")
  await workspaceDb.put({
    ...app,
    ...update,
  })
}

async function addUsersTable(roleInclusion: string[]) {
  await workspaceDb.put({
    _id: "ta_users",
    type: "table",
    name: "Users",
    sourceType: "internal",
    sourceId: "bb_internal",
    schema: {
      roleId: {
        name: "roleId",
        type: "options",
        constraints: {
          type: "string",
          inclusion: roleInclusion,
        },
      },
    },
  })
}

describe("/api/global/roles", () => {
  const config = new TestConfiguration()

  const role = new roles.Role(
    db.generateRoleID(ROLE_NAME),
    ROLE_NAME,
    BuiltinPermissionID.READ_ONLY,
    { displayName: roles.BUILTIN_ROLE_IDS.BASIC }
  )

  beforeAll(async () => {
    await config.beforeAll()
  })

  beforeEach(async () => {
    workspaceId = db.generateWorkspaceID(config.tenantId)
    workspaceDb = db.getDB(workspaceId)
    const mockWorkspaceDB = context.getWorkspaceDB as jest.Mock
    mockWorkspaceDB.mockReturnValue(workspaceDb)

    await addAppMetadata()
    await workspaceDb.put(role)
  })

  afterAll(async () => {
    await config.afterAll()
  })

  afterEach(() => {
    jest.clearAllMocks()
  })

  describe("GET /api/global/roles", () => {
    it("retrieves roles", async () => {
      const res = await config.api.roles.get()
      expect(res.body).toBeDefined()
      expect(res.body[workspaceId].roles.length).toEqual(5)
      expect(res.body[workspaceId].roles.map((r: any) => r._id)).toContain(
        ROLE_NAME
      )
    })

    it.each(["3.0.0", "3.0.1", "3.1.0", "3.0.0+2146.b125a7c"])(
      "exclude POWER roles after v3 (%s)",
      async creationVersion => {
        await updateAppMetadata({ creationVersion })
        const res = await config.api.roles.get()
        expect(res.body).toBeDefined()
        expect(res.body[workspaceId].roles.map((r: any) => r._id)).toEqual([
          ROLE_NAME,
          roles.BUILTIN_ROLE_IDS.ADMIN,
          roles.BUILTIN_ROLE_IDS.BASIC,
          roles.BUILTIN_ROLE_IDS.PUBLIC,
        ])
      }
    )

    it("includes POWER role for v3+ apps when users table references POWER with custom roles", async () => {
      await updateAppMetadata({ creationVersion: "3.0.0" })
      await addUsersTable([
        roles.BUILTIN_ROLE_IDS.ADMIN,
        roles.BUILTIN_ROLE_IDS.POWER,
        roles.BUILTIN_ROLE_IDS.BASIC,
        roles.BUILTIN_ROLE_IDS.PUBLIC,
        ROLE_NAME,
      ])
      const res = await config.api.roles.get()

      expect(res.body[workspaceId].roles.map((r: any) => r._id)).toEqual([
        ROLE_NAME,
        roles.BUILTIN_ROLE_IDS.ADMIN,
        roles.BUILTIN_ROLE_IDS.POWER,
        roles.BUILTIN_ROLE_IDS.BASIC,
        roles.BUILTIN_ROLE_IDS.PUBLIC,
      ])
    })

    it("does not include POWER for v3+ apps when users table only has builtin roles", async () => {
      await updateAppMetadata({ creationVersion: "3.0.0" })
      await addUsersTable([
        roles.BUILTIN_ROLE_IDS.ADMIN,
        roles.BUILTIN_ROLE_IDS.POWER,
        roles.BUILTIN_ROLE_IDS.BASIC,
        roles.BUILTIN_ROLE_IDS.PUBLIC,
      ])
      const res = await config.api.roles.get()

      expect(res.body[workspaceId].roles.map((r: any) => r._id)).toEqual([
        ROLE_NAME,
        roles.BUILTIN_ROLE_IDS.ADMIN,
        roles.BUILTIN_ROLE_IDS.BASIC,
        roles.BUILTIN_ROLE_IDS.PUBLIC,
      ])
    })

    it.each(["2.9.0", "1.0.0", "0.0.0", "2.32.17+2146.b125a7c"])(
      "include POWER roles before v3 (%s)",
      async creationVersion => {
        await updateAppMetadata({ creationVersion })
        const res = await config.api.roles.get()
        expect(res.body).toBeDefined()
        expect(res.body[workspaceId].roles.map((r: any) => r._id)).toEqual([
          ROLE_NAME,
          roles.BUILTIN_ROLE_IDS.ADMIN,
          roles.BUILTIN_ROLE_IDS.POWER,
          roles.BUILTIN_ROLE_IDS.BASIC,
          roles.BUILTIN_ROLE_IDS.PUBLIC,
        ])
      }
    )

    it.each(["invalid", ""])(
      "include POWER roles when the version is corrupted (%s)",
      async creationVersion => {
        await updateAppMetadata({ creationVersion })
        const res = await config.api.roles.get()

        expect(res.body[workspaceId].roles.map((r: any) => r._id)).toEqual([
          ROLE_NAME,
          roles.BUILTIN_ROLE_IDS.ADMIN,
          roles.BUILTIN_ROLE_IDS.POWER,
          roles.BUILTIN_ROLE_IDS.BASIC,
          roles.BUILTIN_ROLE_IDS.PUBLIC,
        ])
      }
    )
  })

  describe("GET api/global/roles/:appId", () => {
    it("finds a role by appId", async () => {
      const res = await config.api.roles.find(workspaceId)
      expect(res.body).toBeDefined()
      expect(res.body.name).toEqual("New App")
    })
  })

  it("allows a Creator to read the roles of an assigned workspace", async () => {
    const user = await config.createUser({
      ...structures.users.user(),
      builder: { creator: true, apps: [workspaceId] },
      roles: { [workspaceId]: "CREATOR" },
    })
    await config.createSession(user)

    const result = await config.withUser(user, () =>
      config.api.roles.find(workspaceId)
    )
    expect(result.body.name).toBe("New App")
  })

  describe("DELETE /api/global/roles/:appId", () => {
    async function createBuilderUser(forWorkspaces: string[] = []) {
      const builderUser = structures.users.builderUser()
      builderUser.builder.apps = [
        ...(builderUser.builder.apps || []),
        ...forWorkspaces,
      ]

      const saveResponse = await config.api.users.saveUser(builderUser, 200)
      const { body: user } = await config.api.users.getUser(
        saveResponse.body._id
      )
      await config.login(user)
      return user
    }

    it("preserves the stored Developer grant when removing a workspace", async () => {
      const user = await config.createUser({
        roles: { [workspaceId]: "BASIC" },
      })
      await config.doInTenant(() =>
        context.getGlobalDB().put({
          ...user,
          builder: { global: true, apps: [workspaceId] },
        })
      )

      await config.api.roles.remove(workspaceId)

      const stored = await config.doInTenant(() =>
        context.getGlobalDB().get<User>(user._id!)
      )
      expect(stored.roles).not.toHaveProperty(workspaceId)
      expect(stored.builder).toEqual({ global: true, creator: true, apps: [] })
    })

    it("removes an app role", async () => {
      let user = structures.users.user()
      user.roles = {
        app_test: "role1",
      }
      const userResponse = await config.createUser(user)
      const res = await config.api.roles.remove(workspaceId)
      const updatedUser = await config.api.users.getUser(userResponse._id!)
      expect(updatedUser.body.roles).not.toHaveProperty(workspaceId)
      expect(res.body.message).toEqual("App role removed from all users")
    })

    it("should allow creator users to remove app roles for workspaces they owe", async () => {
      const builderUser = await createBuilderUser([workspaceId])

      const res = await config.withUser(builderUser, () =>
        config.api.roles.remove(workspaceId, { status: 200 })
      )
      expect(res.body).toEqual({ message: "App role removed from all users" })
    })

    it("should not allow creator users to remove app roles for workspaces they don't owe", async () => {
      const builderUser = await createBuilderUser()

      const res = await config.withUser(builderUser, () =>
        config.api.roles.remove(workspaceId, { status: 403 })
      )
      expect(res.body.message).toBe(
        "Workspace Admin/Builder user only endpoint."
      )
    })
  })
})
