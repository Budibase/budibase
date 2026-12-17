import { randomBytes } from "node:crypto"
import jwt from "jsonwebtoken"
import {
  cache,
  constants,
  context,
  db,
  env,
  features,
  Header,
  setEnv,
  withEnv,
} from "@budibase/backend-core"
import { FeatureFlag, UserStatus, type DevInfo } from "@budibase/types"
import TestConfiguration from "../../tests/utilities/TestConfiguration"
import { createMcpClient, type McpTestClient } from "./client"

describe("MCP workspace access", () => {
  const config = new TestConfiguration()
  let client: McpTestClient
  let restore: () => void
  let workspaceId: string
  let tenantId: string

  beforeAll(async () => {
    await config.init()
    workspaceId = config.getDevWorkspaceId()
    tenantId = config.getTenantId()
    restore = setEnv({
      SELF_HOSTED: false,
      DISABLE_ACCOUNT_PORTAL: "1",
      TENANT_FEATURE_FLAGS: `${tenantId}:MCP`,
    })
    client = await createMcpClient(config)
  })

  afterAll(() => {
    restore?.()
    config.end()
  })

  it.each([
    [
      "cookie-only authentication",
      () =>
        config
          .getRequest()!
          .post(`/mcp/${workspaceId}`)
          .set(config.defaultHeaders()),
    ],
    [
      "conflicting credential headers",
      () => client.post().set(Header.API_KEY, client.apiKey),
    ],
    [
      "a non-Bearer scheme",
      () => client.post().set("Authorization", `Basic ${client.apiKey}`),
    ],
  ] as const)("rejects %s", async (_, send) => {
    await send().expect("WWW-Authenticate", "Bearer").expect(401)
  })

  it("ignores a cookie override enabling MCP for a disabled tenant", async () => {
    const token = jwt.sign(
      { flags: { [FeatureFlag.MCP]: true } },
      env.JWT_SECRET!
    )
    await features.testutils.withFeatureFlags(
      tenantId,
      { [FeatureFlag.MCP]: false },
      async () => {
        await client
          .post()
          .set("Cookie", `${constants.Cookie.FeatureFlags}=${token}`)
          .expect(404)
      }
    )
  })

  it("rejects internal service credentials", async () => {
    await withEnv({ INTERNAL_API_KEY: "test-service-key" }, async () => {
      await client
        .post({ credential: "test-service-key" })
        .set(Header.TENANT_ID, tenantId)
        .expect(403)
    })
  })

  it("accepts the Budibase API key header for a workspace builder", async () => {
    const builder = await config.globalUser({
      builder: { apps: [config.getProdWorkspaceId()] },
    })
    const key = await config.generateApiKey(builder._id)
    await client
      .post()
      .unset("Authorization")
      .set(Header.API_KEY, key)
      .expect(200)
  })

  it("honours builder access inherited from a group", async () => {
    const member = await config.globalUser({ builder: {} })
    const group = await config.createGroup()
    await config.updateGroup({
      ...group,
      builder: { apps: [config.getProdWorkspaceId()] },
    })
    await config.addUserToGroup(group._id!, member._id!)
    const credential = await config.generateApiKey(member._id)
    await client.post({ credential }).expect(200)
  })

  it.each([
    {
      role: "admin",
      user: () => ({ builder: {}, admin: { global: true } }),
      status: 200,
    },
    {
      role: "reader",
      user: () => ({
        builder: {},
        roles: { [config.getProdWorkspaceId()]: "BASIC" },
      }),
      status: 403,
    },
    {
      role: "builder of another workspace",
      user: () => ({ builder: { apps: [db.generateWorkspaceID(tenantId)] } }),
      status: 403,
    },
    {
      role: "inactive builder",
      user: () => ({ status: UserStatus.INACTIVE }),
      status: 403,
    },
  ])("returns $status for a $role", async ({ user, status }) => {
    const owner = await config.globalUser(user())
    const credential = await config.generateApiKey(owner._id)
    await client.post({ credential }).expect(status)
  })

  it("rechecks builder access after permissions change", async () => {
    const builder = await config.globalUser({
      builder: { apps: [config.getProdWorkspaceId()] },
    })
    const credential = await config.generateApiKey(builder._id)
    await client.post({ credential }).expect(200)
    await config.doInTenant(async () => {
      await context.getGlobalDB().put({ ...builder, builder: { apps: [] } })
      await cache.user.invalidateUser(builder._id!)
    })
    await client.post({ credential }).expect(403)
  })

  it("rejects a revoked API key without configuration changes", async () => {
    const builder = await config.globalUser()
    const credential = await config.generateApiKey(builder._id)
    await client.post({ credential }).expect(200)
    await config.doInTenant(async () => {
      const globalDB = context.getGlobalDB()
      const key = await globalDB.get<DevInfo>(
        db.generateDevInfoID(builder._id!)
      )
      await globalDB.remove(key)
    })
    await client.post({ credential }).expect(403)
  })

  it("verifies the workspace metadata before invoking tools", async () => {
    await cache.workspace.invalidateWorkspaceMetadata(workspaceId, {
      ...config.getDevWorkspace(),
      tenantId: "other",
    })
    try {
      await client.post().expect(404)
    } finally {
      await cache.workspace.invalidateWorkspaceMetadata(workspaceId)
    }
  })

  it("rejects a missing workspace", async () => {
    const missing = `app_dev_${tenantId}_${randomBytes(16).toString("hex")}`
    await client.post({ workspaceId: missing }).expect(404)
  })
})
