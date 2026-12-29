import { randomBytes, randomUUID } from "node:crypto"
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
import {
  FeatureFlag,
  InternalTable,
  UserStatus,
  type DevInfo,
} from "@budibase/types"
import { createMcpClient, type McpTestClient } from "../../../mcp/tests/client"
import { inspectWorkspace } from "../../../mcp/tools/workspace"
import TestConfiguration from "../../../tests/utilities/TestConfiguration"

jest.mock("../../../mcp/tools/workspace", () => {
  const tools = jest.requireActual<
    typeof import("../../../mcp/tools/workspace")
  >("../../../mcp/tools/workspace")
  return { ...tools, inspectWorkspace: jest.fn(tools.inspectWorkspace) }
})

describe("/mcp/:workspaceId", () => {
  const config = new TestConfiguration()
  const other = new TestConfiguration()
  const request = config.getRequest()!
  let siblingWorkspaceId: string
  let siblingAppId: string
  let client: McpTestClient
  let otherClient: McpTestClient
  let restoreCore: () => void
  let workspaceId: string
  let tenantId: string

  beforeAll(async () => {
    await config.init()
    siblingWorkspaceId = config.getDevWorkspaceId()
    siblingAppId = config.getDefaultWorkspaceAppId()
    await config.createWorkspace()
    await other.init()
    workspaceId = config.getDevWorkspaceId()
    tenantId = config.getTenantId()
    restoreCore = setEnv({
      MULTI_TENANCY: "1",
      DISABLE_ACCOUNT_PORTAL: "1",
      TENANT_FEATURE_FLAGS: `${tenantId}:MCP,${other.getTenantId()}:MCP`,
    })
    client = await createMcpClient(config)
    otherClient = await createMcpClient(other)
  })

  afterAll(() => {
    restoreCore?.()
    other.end()
    config.end()
  })

  it("logs unexpected errors without exposing them to the client", async () => {
    const correlationId = randomUUID()
    const error = new Error("Internal database failure")
    const log = jest.spyOn(console, "error").mockImplementation(() => {})
    jest.mocked(inspectWorkspace).mockRejectedValueOnce(error)
    try {
      const { body } = await client
        .toolRequest({ name: "inspect_workspace" })
        .set(Header.CORRELATION_ID, correlationId)
        .expect(200)
      expect(body.result).toMatchObject({
        isError: true,
        content: [
          { text: `Workspace inspection failed. Reference: ${correlationId}` },
        ],
      })
      expect(log).toHaveBeenCalledWith(
        "Budibase MCP tool failed",
        { operation: "inspect_workspace" },
        error
      )
    } finally {
      log.mockRestore()
    }
  })

  it("initializes a stateless MCP client", async () => {
    const { body } = await client
      .post({
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "test", version: "1" },
        },
      })
      .expect(200)
    expect(body.result.serverInfo.name).toBe("budibase-workspace")
  })

  it("lists available MCP tools", async () => {
    const { body } = await client.post().expect(200)
    expect(
      body.result.tools.map((tool: { name: string }) => tool.name).sort()
    ).toEqual([
      "create_app",
      "create_table",
      "get_table",
      "inspect_workspace",
      "update_table",
    ])
  })

  it("lists inspect_workspace as read-only with its output schema", async () => {
    const { body } = await client.post().expect(200)
    expect(
      body.result.tools.find(
        (tool: { name: string }) => tool.name === "inspect_workspace"
      )
    ).toMatchObject({
      name: "inspect_workspace",
      annotations: { readOnlyHint: true },
      outputSchema: {
        type: "object",
        properties: {
          apps: { type: "array" },
          screens: { type: "array" },
          tables: { type: "array" },
        },
      },
    })
  })

  it("uses the authenticated tenant despite a conflicting tenant header", async () => {
    await client
      .post()
      .set(Header.TENANT_ID, other.getTenantId())
      .expect(Header.TENANT_ID, tenantId)
      .expect(200)
  })

  it("rejects writes when the workspace header conflicts with the URL", async () => {
    await client
      .toolRequest({
        name: "create_app",
        args: { name: "Unapproved", url: "/unapproved" },
      })
      .set(Header.WORKSPACE_ID, siblingWorkspaceId)
      .expect(403)
  })

  it("allows a tenant admin to inspect another development workspace by URL", async () => {
    const admin = await config.globalUser({
      builder: {},
      admin: { global: true },
    })
    const { apps } = await client.callTool({
      name: "inspect_workspace",
      credential: await config.generateApiKey(admin._id),
      workspaceId: siblingWorkspaceId,
    })
    expect(apps).toContainEqual(
      expect.objectContaining({ appId: siblingAppId })
    )
    expect(apps).not.toContainEqual(
      expect.objectContaining({ appId: config.getDefaultWorkspaceAppId() })
    )
  })

  it("rejects a workspace URL from another tenant", async () => {
    await client.post({ workspaceId: other.getDevWorkspaceId() }).expect(403)
  })

  it("limits a workspace builder to their own workspace within the tenant", async () => {
    const builder = await config.globalUser({
      builder: { apps: [config.getProdWorkspaceId()] },
    })
    const credential = await config.generateApiKey(builder._id)
    await client
      .post()
      .unset("Authorization")
      .set(Header.API_KEY, credential)
      .expect(200)
    await client
      .post({ credential, workspaceId: siblingWorkspaceId })
      .expect(403)
  })

  it("rejects a production workspace", async () => {
    await client.post({ workspaceId: config.getProdWorkspaceId() }).expect(404)
  })

  it("requires a workspace in the path even with a workspace header", async () => {
    await request
      .post("/mcp")
      .set("Host", config.tenantHost())
      .set(Header.WORKSPACE_ID, workspaceId)
      .expect(404)
  })

  it("returns 404 only for the tenant with MCP explicitly disabled", async () => {
    await withEnv(
      {
        TENANT_FEATURE_FLAGS: `${tenantId}:MCP:!MCP,${other.getTenantId()}:MCP`,
      },
      async () => {
        await client.post().expect(404)
        await otherClient.post().expect(200)
      }
    )
  })

  it("rejects browser requests", async () => {
    await client.post().set("Origin", "https://example.com").expect(403)
  })

  it("returns 404 for an unconfigured tenant when another tenant has MCP enabled", async () => {
    await withEnv({ TENANT_FEATURE_FLAGS: `${tenantId}:MCP` }, async () => {
      await otherClient.post().expect(404)
    })
  })

  it("lists only resources from the URL workspace", async () => {
    const table = await config.createTable()
    const screen = await config.createScreen()
    const { apps, tables, screens } = await client.callTool({
      name: "inspect_workspace",
    })
    const appId = config.getDefaultWorkspaceAppId()
    expect(apps).toContainEqual(expect.objectContaining({ appId }))
    expect(apps).not.toContainEqual(
      expect.objectContaining({ appId: siblingAppId })
    )
    expect(tables).toContainEqual(
      expect.objectContaining({ tableId: table._id })
    )
    expect(tables).not.toContainEqual(
      expect.objectContaining({ tableId: InternalTable.USER_METADATA })
    )
    expect(screens).toContainEqual(
      expect.objectContaining({
        screenId: screen._id,
        appId,
        builderPath: `/builder/workspace/${workspaceId}/design/${appId}/${screen._id}`,
      })
    )
  })

  describe("workspace access", () => {
    it("rejects anonymous requests before reaching the controller", async () => {
      await client.post().unset("Authorization").expect(403)
    })

    it("rejects cookie-only authentication", async () => {
      await request
        .post(`/mcp/${workspaceId}`)
        .set(config.defaultHeaders())
        .expect(403)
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
        role: "reader",
        user: () => ({
          builder: {},
          roles: { [config.getProdWorkspaceId()]: "BASIC" },
        }),
      },
      {
        role: "inactive builder",
        user: () => ({ status: UserStatus.INACTIVE }),
      },
    ])("rejects a $role", async ({ user }) => {
      const owner = await config.globalUser(user())
      const credential = await config.generateApiKey(owner._id)
      await client.post({ credential }).expect(403)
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

  it("returns a safe SDK error for a table outside the native table scope", async () => {
    const { body } = await client
      .toolRequest({
        name: "get_table",
        args: { tableId: InternalTable.USER_METADATA },
      })
      .expect(200)
    expect(body.result).toMatchObject({
      isError: true,
      content: [
        { text: "Native table not found in the configured workspace." },
      ],
    })
  })

  it("rejects the entire patch when a column removal would delete data", async () => {
    const table = await config.createTable()
    const tableId = table._id!
    const row = await config.api.row.save(tableId, { name: "Keep me" })
    const { body } = await client
      .toolRequest({
        name: "update_table",
        args: {
          tableId,
          expectedRevision: table._rev,
          patches: [
            {
              op: "add_column",
              name: "Extra",
              type: "string",
              required: false,
            },
            { op: "remove_column", name: "name" },
          ],
        },
      })
      .expect(200)
    expect(body.result.isError).toBe(true)
    const saved = await client.callTool({
      name: "get_table",
      args: { tableId },
    })
    expect(saved.tableRevision).toBe(table._rev)
    expect(await config.api.row.get(tableId, row._id!)).toMatchObject({
      name: "Keep me",
    })
  })
})
