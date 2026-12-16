import { randomBytes } from "node:crypto"
import { Header, setEnv, withEnv } from "@budibase/backend-core"
import { InternalTable } from "@budibase/types"
import { createMcpClient, type McpTestClient } from "../../../mcp/tests/client"
import { inspectWorkspace } from "../../../mcp/tools/workspace"
import TestConfiguration from "../../../tests/utilities/TestConfiguration"

jest.mock("../../../mcp/tools/workspace", () => {
  const tools = jest.requireActual<
    typeof import("../../../mcp/tools/workspace")
  >("../../../mcp/tools/workspace")
  return { ...tools, inspectWorkspace: jest.fn(tools.inspectWorkspace) }
})

describe("/mcp", () => {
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
      TENANT_FEATURE_FLAGS: `${tenantId}:MCP=${workspaceId},${other.getTenantId()}:MCP=${other.getDevWorkspaceId()}`,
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
    const error = new Error("Internal database failure")
    const log = jest.spyOn(console, "error").mockImplementation(() => {})
    jest.mocked(inspectWorkspace).mockRejectedValueOnce(error)
    try {
      const { body } = await client
        .toolRequest({ name: "inspect_workspace" })
        .expect(200)
      expect(body.result).toMatchObject({
        isError: true,
        content: [
          { text: "Tool failed. Inspect the workspace before retrying." },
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

  it("allows self-hosted access when the default tenant's MCP workspace flag is on", async () => {
    await withEnv({ SELF_HOSTED: true, MULTI_TENANCY: undefined }, async () => {
      const local = new TestConfiguration()
      try {
        local.tenantId = "default"
        local.csrfToken = randomBytes(16).toString("hex")
        local.user = await local.globalUser()
        const workspace = await local.createWorkspace()
        await withEnv(
          { TENANT_FEATURE_FLAGS: `default:MCP=${workspace.appId}` },
          async () => {
            const localClient = await createMcpClient(local)
            const { apps } = await localClient.callTool({
              name: "inspect_workspace",
            })
            expect(apps).toContainEqual(
              expect.objectContaining({
                appId: local.getDefaultWorkspaceAppId(),
              })
            )
          }
        )
      } finally {
        local.end()
      }
    })
  })

  it.each([
    { state: "missing", flags: "" },
    { state: "disabled", flags: "default:MCP=app_dev_123:!MCP" },
  ])(
    "returns 404 on self-hosted when the MCP workspace flag is $state",
    async ({ flags }) => {
      await withEnv(
        {
          SELF_HOSTED: true,
          MULTI_TENANCY: undefined,
          TENANT_FEATURE_FLAGS: flags,
        },
        async () => {
          await request.post("/mcp").set("Host", "example.com").expect(404)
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
    expect(
      body.result.tools.map((tool: { name: string }) => tool.name).sort()
    ).toEqual([
      "create_app",
      "create_screen",
      "create_table",
      "get_component_catalog",
      "get_screen",
      "get_table",
      "inspect_workspace",
      "update_screen",
      "update_table",
    ])
  })

  it("uses the authenticated tenant despite a conflicting tenant header", async () => {
    await client
      .post()
      .set(Header.TENANT_ID, other.getTenantId())
      .expect(Header.TENANT_ID, tenantId)
      .expect(200)
  })

  it("accepts a header matching the configured workspace", async () => {
    await client.post().set(Header.WORKSPACE_ID, workspaceId).expect(200)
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

  it("rejects writes to another workspace even for a tenant admin", async () => {
    await client
      .post({
        credential: await sibling.generateApiKey(),
        method: "tools/call",
        params: {
          name: "create_app",
          arguments: { name: "Unapproved", url: "/unapproved" },
        },
      })
      .set(Header.WORKSPACE_ID, sibling.getDevWorkspaceId())
      .expect(403)
  })

  it("cannot create a screen in a sibling workspace", async () => {
    const { body } = await client
      .toolRequest({
        name: "create_screen",
        args: {
          appId: sibling.getDefaultWorkspaceAppId(),
          name: "Other",
          route: "/other",
          components: [],
        },
      })
      .expect(200)
    expect(body.result).toMatchObject({
      isError: true,
      content: [{ text: "App not found in the configured workspace." }],
    })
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

  it("isolates a malformed binding from other tenants", async () => {
    await withEnv(
      {
        TENANT_FEATURE_FLAGS: `${tenantId}:MCP=invalid,${other.getTenantId()}:MCP=${other.getDevWorkspaceId()}`,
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

  it("requires a user API key", async () => {
    await request.post("/mcp").expect("WWW-Authenticate", "Bearer").expect(401)
  })

  it("lists only resources from the configured workspace", async () => {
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

  it("creates and edits a table-backed app, retrying only the failed screen change", async () => {
    const { callTool, toolRequest } = client
    const { appId } = await callTool({
      name: "create_app",
      args: { name: "Assets", url: "/assets" },
    })
    const { tableId, tableRevision } = await callTool({
      name: "create_table",
      args: {
        name: "Assets",
        columns: [{ name: "Name", type: "string", required: true }],
      },
    })
    const dataSource = { type: "table", tableId, resourceId: tableId }
    const screen = await callTool({
      name: "create_screen",
      args: {
        appId,
        name: "Add asset",
        route: "/add-asset",
        components: [
          {
            key: "form",
            type: "@budibase/standard-components/formblock",
            name: "Asset form",
            settings: {
              actionType: "Create",
              dataSource,
              fields: [{ name: "Name", active: true }],
            },
          },
        ],
      },
    })

    await callTool({
      name: "update_table",
      args: {
        tableId,
        expectedRevision: tableRevision,
        patches: [
          { op: "add_column", name: "Notes", type: "string", required: false },
        ],
      },
    })
    const edit = (names: string[]) => ({
      name: "update_screen",
      args: {
        screenId: screen.screenId,
        expectedRevision: screen.screenRevision,
        patches: [
          {
            op: "update_component",
            componentId: screen.components._children[0]._id,
            settings: { fields: names.map(name => ({ name, active: true })) },
          },
        ],
      },
    })
    const rejected = await toolRequest(edit(["Missing"])).expect(200)
    expect(rejected.body.result).toMatchObject({
      isError: true,
      content: [{ text: expect.stringContaining("Missing") }],
    })
    await callTool(edit(["Name", "Notes"]))
    const savedTable = await callTool({ name: "get_table", args: { tableId } })
    const savedScreen = await callTool({
      name: "get_screen",
      args: { screenId: screen.screenId },
    })
    expect(savedTable.schema).toMatchObject({
      Name: { type: "string" },
      Notes: { type: "string" },
    })
    expect(savedScreen.components._children).toMatchObject([
      {
        actionType: "Create",
        dataSource,
        fields: [
          { name: "Name", active: true },
          { name: "Notes", active: true },
        ],
      },
    ])
    const otherWorkspace = await otherClient.callTool({
      name: "inspect_workspace",
    })
    expect(otherWorkspace.apps).not.toContainEqual(
      expect.objectContaining({ appId })
    )
  })
})
