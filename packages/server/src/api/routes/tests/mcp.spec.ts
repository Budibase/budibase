import { randomBytes, randomUUID } from "node:crypto"
import { Header, setEnv, withEnv } from "@budibase/backend-core"
import { InternalTable } from "@budibase/types"
import { createMcpClient, type McpTestClient } from "../../../mcp/tests/client"
import { inspectWorkspace } from "../../../mcp/tools/workspace"
import { workspaceMigrations } from "../../../middleware/workspaceMigrations"
import TestConfiguration from "../../../tests/utilities/TestConfiguration"

jest.mock("../../../middleware/workspaceMigrations", () => {
  const middleware = jest.requireActual<
    typeof import("../../../middleware/workspaceMigrations")
  >("../../../middleware/workspaceMigrations")
  return {
    ...middleware,
    workspaceMigrations: jest.fn(middleware.workspaceMigrations),
  }
})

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
  const sibling = new TestConfiguration()
  let client: McpTestClient
  let otherClient: McpTestClient
  let restoreCore: () => void
  let workspaceId: string
  let tenantId: string

  beforeAll(async () => {
    await config.init()
    await other.init()
    workspaceId = config.getDevWorkspaceId()
    tenantId = config.getTenantId()
    restoreCore = setEnv({
      SELF_HOSTED: false,
      DISABLE_ACCOUNT_PORTAL: "1",
      TENANT_FEATURE_FLAGS: `${tenantId}:MCP,${other.getTenantId()}:MCP`,
    })
    client = await createMcpClient(config)
    otherClient = await createMcpClient(other)
    sibling.tenantId = tenantId
    sibling.csrfToken = randomBytes(16).toString("hex")
    sibling.user = await sibling.globalUser({ admin: { global: true } })
    await sibling.createWorkspace()
  })

  afterAll(() => {
    restoreCore?.()
    sibling.end()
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
        expect.objectContaining({
          operation: "inspect_workspace",
          workspaceId,
        }),
        error
      )
    } finally {
      log.mockRestore()
    }
  })

  it("allows self-hosted access when the default tenant's MCP flag is on", async () => {
    await withEnv({ SELF_HOSTED: true, MULTI_TENANCY: undefined }, async () => {
      const local = new TestConfiguration()
      try {
        local.tenantId = "default"
        local.csrfToken = randomBytes(16).toString("hex")
        local.user = await local.globalUser()
        await local.createWorkspace()
        await withEnv({ TENANT_FEATURE_FLAGS: "default:MCP" }, async () => {
          const localClient = await createMcpClient(local)
          const { apps } = await localClient.callTool({
            name: "inspect_workspace",
          })
          expect(apps).toContainEqual(
            expect.objectContaining({
              appId: local.getDefaultWorkspaceAppId(),
            })
          )
        })
      } finally {
        local.end()
      }
    })
  })

  it.each([
    { state: "missing", flags: "" },
    { state: "disabled", flags: "default:MCP:!MCP" },
  ])(
    "returns 404 on self-hosted when the MCP flag is $state",
    async ({ flags }) => {
      await withEnv(
        {
          SELF_HOSTED: true,
          MULTI_TENANCY: undefined,
          TENANT_FEATURE_FLAGS: flags,
        },
        async () => {
          await request
            .post("/mcp/app_dev_123")
            .set("Host", "example.com")
            .expect(404)
        }
      )
    }
  )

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
    expect(body.result.tools).toMatchObject([{ name: "inspect_workspace" }])
  })

  it("uses the authenticated tenant despite a conflicting tenant header", async () => {
    await client
      .post()
      .set(Header.TENANT_ID, other.getTenantId())
      .expect(Header.TENANT_ID, tenantId)
      .expect(200)
  })

  it("accepts a header matching the URL workspace", async () => {
    const { body } = await client
      .toolRequest({ name: "inspect_workspace" })
      .set(Header.WORKSPACE_ID, workspaceId)
      .expect(200)
    expect(JSON.parse(body.result.content[0].text).apps).toContainEqual(
      expect.objectContaining({ appId: config.getDefaultWorkspaceAppId() })
    )
  })

  it.each([
    [
      "header",
      () => client.post().set(Header.WORKSPACE_ID, other.getDevWorkspaceId()),
    ],
    ["query", () => client.post().query({ appId: other.getDevWorkspaceId() })],
    ["body", () => client.post().send({ appId: other.getDevWorkspaceId() })],
  ] as const)("rejects a conflicting workspace in the %s", async (_, send) => {
    await send().expect(403)
  })

  it("allows a tenant admin to inspect another development workspace by URL", async () => {
    const { apps } = await client.callTool({
      name: "inspect_workspace",
      workspaceId: sibling.getDevWorkspaceId(),
    })
    expect(apps).toContainEqual(
      expect.objectContaining({ appId: sibling.getDefaultWorkspaceAppId() })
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
    await client.post({ credential }).expect(200)
    await client
      .post({ credential, workspaceId: sibling.getDevWorkspaceId() })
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

  it("rejects a user key on another tenant's host", async () => {
    await client.post({ host: other.tenantHost() }).expect(403)
  })

  it("cannot use a forwarded host to override the tenant hostname", async () => {
    await client
      .post({ host: other.tenantHost() })
      .set("X-Forwarded-Host", config.tenantHost())
      .expect(403)
  })

  it("stops a disabled tenant before migrations and runs them once for an enabled tenant", async () => {
    await withEnv(
      {
        TENANT_FEATURE_FLAGS: `${tenantId}:MCP:!MCP,${other.getTenantId()}:MCP`,
      },
      async () => {
        jest.mocked(workspaceMigrations).mockClear()
        await client.post().expect(404)
        expect(workspaceMigrations).not.toHaveBeenCalled()
        await otherClient.post().expect(200)
        expect(workspaceMigrations).toHaveBeenCalledTimes(1)
      }
    )
  })

  it("rejects browser requests", async () => {
    await client.post().set("Origin", "https://example.com").expect(403)
  })

  it("requires a user API key", async () => {
    await request
      .post(`/mcp/${workspaceId}`)
      .set("Host", config.tenantHost())
      .expect("WWW-Authenticate", "Bearer")
      .expect(401)
  })

  it("does not challenge an unconfigured host when another tenant has MCP enabled", async () => {
    await withEnv({ TENANT_FEATURE_FLAGS: `${tenantId}:MCP` }, async () => {
      await request
        .post(`/mcp/${workspaceId}`)
        .set("Host", other.tenantHost())
        .expect(404)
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
      expect.objectContaining({ appId: sibling.getDefaultWorkspaceAppId() })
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
})
