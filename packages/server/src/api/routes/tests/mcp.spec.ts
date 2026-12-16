import { randomBytes } from "node:crypto"
import {
  cache,
  configs,
  context,
  db,
  Header,
  setEnv,
  withEnv,
} from "@budibase/backend-core"
import { UserStatus, type DevInfo } from "@budibase/types"
import TestConfiguration from "../../../tests/utilities/TestConfiguration"

describe("/mcp", () => {
  const config = new TestConfiguration()
  const other = new TestConfiguration()
  const request = config.getRequest()!
  let apiKey: string
  let otherKey: string
  const post = ({
    credential = apiKey,
    host = config.tenantHost(),
    method = "tools/list",
    params = {},
  } = {}) =>
    request
      .post("/mcp")
      .set("Host", host)
      .set("Authorization", `Bearer ${credential}`)
      .set("Accept", "application/json, text/event-stream")
      .send({ jsonrpc: "2.0", id: 1, method, params })

  const callTool = async ({
    name,
    args,
  }: {
    name: string
    args: Record<string, unknown>
  }) => {
    const { body } = await post({
      method: "tools/call",
      params: { name, arguments: args },
    }).expect(200)
    return JSON.parse(body.result.content[0].text)
  }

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
    apiKey = await config.generateApiKey()
    otherKey = await other.generateApiKey()
  })

  afterAll(() => {
    restoreCore?.()
    config.end()
    other.end()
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
            const { body } = await post({
              host: "example.com",
              credential: await local.generateApiKey(),
              method: "tools/call",
              params: { name: "inspect_workspace", arguments: {} },
            }).expect(200)
            expect(JSON.parse(body.result.content[0].text).apps).toContainEqual(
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

  it("accepts the Budibase API key header for a workspace builder", async () => {
    const builder = await config.globalUser({
      builder: { apps: [config.getProdWorkspaceId()] },
    })
    const key = await config.generateApiKey(builder._id)
    await post().unset("Authorization").set(Header.API_KEY, key).expect(200)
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
    await post({ credential }).expect(200)
  })

  it("denies writes by a builder scoped to a different workspace", async () => {
    const anotherWorkspace = db.generateWorkspaceID(tenantId)
    const builder = await config.globalUser({
      builder: { apps: [anotherWorkspace] },
    })
    await post({
      credential: await config.generateApiKey(builder._id),
      method: "tools/call",
      params: {
        name: "create_app",
        arguments: { name: "Unapproved", url: "/unapproved" },
      },
    })
      .set(Header.WORKSPACE_ID, anotherWorkspace)
      .expect(403)
  })

  it("allows an administrator without explicit builder access", async () => {
    const admin = await config.globalUser({
      builder: {},
      admin: { global: true },
    })
    await post({ credential: await config.generateApiKey(admin._id) }).expect(
      200
    )
  })

  it("rejects a user who can only use the app", async () => {
    const reader = await config.globalUser({
      builder: {},
      roles: { [config.getProdWorkspaceId()]: "BASIC" },
    })
    await post({ credential: await config.generateApiKey(reader._id) }).expect(
      403
    )
  })

  it("rejects an inactive API key owner", async () => {
    const builder = await config.globalUser()
    await config.doInTenant(() =>
      context.getGlobalDB().put({ ...builder, status: UserStatus.INACTIVE })
    )
    await post({ credential: await config.generateApiKey(builder._id) }).expect(
      403
    )
  })

  it("rechecks builder access after permissions change", async () => {
    const builder = await config.globalUser({
      builder: { apps: [config.getProdWorkspaceId()] },
    })
    const credential = await config.generateApiKey(builder._id)
    await post({ credential }).expect(200)
    await config.doInTenant(async () => {
      await context.getGlobalDB().put({ ...builder, builder: { apps: [] } })
      await cache.user.invalidateUser(builder._id!)
    })
    await post({ credential }).expect(403)
  })

  it("rejects a revoked API key without configuration changes", async () => {
    const builder = await config.globalUser()
    const credential = await config.generateApiKey(builder._id)
    await post({ credential }).expect(200)
    await config.doInTenant(async () => {
      const globalDB = context.getGlobalDB()
      const key = await globalDB.get<DevInfo>(
        db.generateDevInfoID(builder._id!)
      )
      await globalDB.remove(key)
    })
    await post({ credential }).expect(403)
  })

  it("rejects cookie-only authentication", async () => {
    await request.post("/mcp").set(config.defaultHeaders()).expect(401)
  })

  it("rejects internal service credentials", async () => {
    await withEnv({ INTERNAL_API_KEY: "test-service-key" }, async () => {
      await post({ credential: "test-service-key" })
        .set(Header.TENANT_ID, tenantId)
        .expect(403)
    })
  })

  it("rejects conflicting credential headers", async () => {
    await post().set(Header.API_KEY, otherKey).expect(401)
  })

  it("rejects a valid key sent with a non-Bearer scheme", async () => {
    await post()
      .set("Authorization", `Basic ${apiKey}`)
      .expect("WWW-Authenticate", "Bearer")
      .expect(401)
  })

  it("matches the tenant hostname regardless of case and port", async () => {
    await post({ host: `${config.tenantHost().toUpperCase()}:10000` }).expect(
      200
    )
  })

  it("initializes a stateless MCP client", async () => {
    const { body } = await post({
      method: "initialize",
      params: {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "test", version: "1" },
      },
    }).expect(200)
    expect(body.result.serverInfo.name).toBe("budibase-workspace")
  })

  it("lists tools for the second tenant with its own credential", async () => {
    const { body } = await post({
      host: other.tenantHost(),
      credential: otherKey,
    }).expect(200)
    expect(body.result.tools).toContainEqual(
      expect.objectContaining({ name: "inspect_workspace" })
    )
  })

  it("uses the authenticated tenant despite a conflicting tenant header", async () => {
    await post()
      .set(Header.TENANT_ID, other.getTenantId())
      .expect(Header.TENANT_ID, tenantId)
      .expect(200)
  })

  it("rejects a conflicting workspace header", async () => {
    await post().set(Header.WORKSPACE_ID, other.getDevWorkspaceId()).expect(403)
  })

  it("accepts a header matching the configured workspace", async () => {
    await post().set(Header.WORKSPACE_ID, workspaceId).expect(200)
  })

  it("rejects writes to another workspace even for a tenant admin", async () => {
    const sibling = new TestConfiguration()
    try {
      sibling.tenantId = tenantId
      sibling.csrfToken = randomBytes(16).toString("hex")
      sibling.user = await sibling.globalUser({ admin: { global: true } })
      await sibling.createWorkspace()
      await post({
        credential: await sibling.generateApiKey(sibling.user._id),
        method: "tools/call",
        params: {
          name: "create_app",
          arguments: { name: "Unapproved", url: "/unapproved" },
        },
      })
        .set(Header.WORKSPACE_ID, sibling.getDevWorkspaceId())
        .expect(403)
    } finally {
      sibling.end()
    }
  })

  it("rejects a conflicting workspace query parameter", async () => {
    await post().query({ appId: other.getDevWorkspaceId() }).expect(403)
  })

  it("rejects a conflicting workspace in the JSON-RPC envelope", async () => {
    await post().send({ appId: other.getDevWorkspaceId() }).expect(403)
  })

  it("cannot fetch an app from a different workspace of the same tenant", async () => {
    const sibling = new TestConfiguration()
    try {
      sibling.tenantId = tenantId
      sibling.csrfToken = randomBytes(16).toString("hex")
      sibling.user = await sibling.globalUser()
      await sibling.createWorkspace()
      const { body } = await post({
        method: "tools/call",
        params: {
          name: "get_app_structure",
          arguments: { appId: sibling.getDefaultWorkspaceAppId() },
        },
      }).expect(200)
      expect(body.result).toMatchObject({
        isError: true,
        content: [
          { type: "text", text: "App not found in the configured workspace." },
        ],
      })
    } finally {
      sibling.end()
    }
  })

  it("creates an app only in the configured workspace", async () => {
    await post({
      method: "tools/call",
      params: {
        name: "create_app",
        arguments: { name: "Inventory", url: "/inventory" },
      },
    }).expect(200)
    const inspect = {
      method: "tools/call",
      params: { name: "inspect_workspace", arguments: {} },
    }
    const here = await post(inspect).expect(200)
    const there = await post({
      ...inspect,
      host: other.tenantHost(),
      credential: otherKey,
    }).expect(200)
    expect(here.body.result.content[0].text).toContain("Inventory")
    expect(there.body.result.content[0].text).not.toContain("Inventory")
  })

  it("returns component settings and examples from the bundled catalog", async () => {
    const type = "@budibase/standard-components/formblock"
    const catalog = await callTool({
      name: "get_component_catalog",
      args: { types: [type] },
    })
    expect(catalog.components).toMatchObject([
      { type, example: { type, settings: { actionType: "Create" } } },
    ])
  })

  it("only advertises additive table patches", async () => {
    const { body } = await post().expect(200)
    const tool = body.result.tools.find(
      ({ name }: { name: string }) => name === "update_table"
    )
    expect(
      tool.inputSchema.properties.patches.items.properties.op
    ).toMatchObject({
      const: "add_column",
    })
  })

  it.each([
    { name: "Standalone", prefix: [] },
    {
      name: "Mixed",
      prefix: [
        { op: "add_column", name: "Extra", type: "string", required: false },
      ],
    },
  ])(
    "rejects $name column removal without changing the table or its rows",
    async ({ name, prefix }) => {
      const table = await callTool({
        name: "create_table",
        args: {
          name,
          columns: [
            { name: "Title", type: "string", required: true },
            { name: "Notes", type: "string", required: false },
          ],
        },
      })
      const { tableId, tableRevision } = table
      const row = await config.api.row.save(tableId, {
        Title: "Test",
        Notes: "Keep me",
      })
      const { body } = await post({
        method: "tools/call",
        params: {
          name: "update_table",
          arguments: {
            tableId,
            expectedRevision: tableRevision,
            patches: [...prefix, { op: "remove_column", name: "Notes" }],
          },
        },
      }).expect(200)

      expect(body.result.isError).toBe(true)
      expect(await callTool({ name: "get_table", args: { tableId } })).toEqual(
        table
      )
      expect(await config.api.row.get(tableId, row._id!)).toMatchObject({
        Notes: "Keep me",
      })
    }
  )

  it("recovers from a rejected screen edit without repeating the table change", async () => {
    const table = await callTool({
      name: "create_table",
      args: {
        name: "Assets",
        columns: [{ name: "Name", type: "string", required: true }],
      },
    })
    const { tableId, tableRevision } = table
    const dataSource = { type: "table", tableId, resourceId: tableId }
    const screen = await callTool({
      name: "create_screen",
      args: {
        appId: config.getDefaultWorkspaceAppId(),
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
    const rejected = await post({
      method: "tools/call",
      params: {
        name: "update_screen",
        arguments: {
          screenId: screen.screenId,
          expectedRevision: screen.screenRevision,
          patches: [
            {
              op: "update_component",
              componentId: screen.components._children[0]._id,
              settings: { fields: [{ name: "Missing", active: true }] },
            },
          ],
        },
      },
    }).expect(200)
    expect(rejected.body.result).toMatchObject({
      isError: true,
      content: [{ text: expect.stringContaining("Missing") }],
    })
    await callTool({
      name: "update_screen",
      args: {
        screenId: screen.screenId,
        expectedRevision: screen.screenRevision,
        patches: [
          {
            op: "update_component",
            componentId: screen.components._children[0]._id,
            settings: {
              fields: [
                { name: "Name", active: true },
                { name: "Notes", active: true },
              ],
            },
          },
        ],
      },
    })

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
  })

  it("rejects a user key on another tenant's host", async () => {
    await post({ host: other.tenantHost() }).expect(403)
  })

  it("cannot use a forwarded host to override the tenant hostname", async () => {
    await post({ host: other.tenantHost() })
      .set("X-Forwarded-Host", config.tenantHost())
      .expect(403)
  })

  it.each<[string, () => string]>([
    ["disabled", () => `MCP=${workspaceId}:!MCP`],
    ["malformed", () => "MCP=invalid"],
    ["duplicated", () => `MCP=${workspaceId}:MCP=${workspaceId}`],
  ])(
    "keeps the second tenant enabled when the first binding is %s",
    async (_, flags) => {
      await withEnv(
        {
          TENANT_FEATURE_FLAGS: `${tenantId}:${flags()},${other.getTenantId()}:MCP=${other.getDevWorkspaceId()}`,
        },
        async () => {
          await post().expect(404)
          await post({ host: other.tenantHost(), credential: otherKey }).expect(
            200
          )
        }
      )
    }
  )

  it("rejects browser requests", async () => {
    await post().set("Origin", "https://example.com").expect(403)
  })

  it("returns 404 for disabled MCP without credentials", async () => {
    await withEnv({ TENANT_FEATURE_FLAGS: "" }, async () => {
      await request.post("/mcp").expect(404)
    })
  })

  it("requires a user API key", async () => {
    await request.post("/mcp").expect("WWW-Authenticate", "Bearer").expect(401)
  })

  it("rejects an invalid API key", async () => {
    await post({ credential: randomBytes(32).toString("hex") }).expect(403)
  })

  it.each(["get", "put", "patch", "delete", "head"] as const)(
    "rejects %s with Allow: POST",
    async method => {
      await request[method]("/mcp")
        .set("Host", config.tenantHost())
        .set("Authorization", `Bearer ${apiKey}`)
        .expect("Allow", "POST")
        .expect(405)
    }
  )

  it.each<[string, () => string]>([
    ["no flag", () => ""],
    ["a global disable", () => `${tenantId}:MCP=${workspaceId},*:!MCP`],
    ["a wildcard", () => `*:MCP=${workspaceId}`],
    ["a disabled flag", () => `${tenantId}:MCP=${workspaceId}:!MCP`],
    ["a mismatched tenant", () => `${other.getTenantId()}:MCP=${workspaceId}`],
    [
      "an ambiguous binding",
      () => `${tenantId}:MCP=${workspaceId}:MCP=${workspaceId}`,
    ],
  ])("fails closed with %s", async (_, flags) => {
    await withEnv({ TENANT_FEATURE_FLAGS: flags() }, async () => {
      await post().expect(404)
    })
  })

  it("rejects production workspaces", async () => {
    await withEnv(
      {
        TENANT_FEATURE_FLAGS: `${tenantId}:MCP=${config.getProdWorkspaceId()}`,
      },
      async () => {
        await post().expect(404)
      }
    )
  })

  it("verifies the workspace metadata before invoking tools", async () => {
    await cache.workspace.invalidateWorkspaceMetadata(workspaceId, {
      ...config.getDevWorkspace(),
      tenantId: other.getTenantId(),
    })
    try {
      await post().expect(404)
    } finally {
      await cache.workspace.invalidateWorkspaceMetadata(workspaceId)
    }
  })

  it("rejects a missing workspace", async () => {
    const missing = `app_dev_${tenantId}_${randomBytes(16).toString("hex")}`
    await withEnv(
      { TENANT_FEATURE_FLAGS: `${tenantId}:MCP=${missing}` },
      async () => {
        await post().expect(404)
      }
    )
  })

  it("denies inactive tenants", async () => {
    await other.doInTenant(async () => {
      const settings = await configs.getSettingsConfigDoc()
      settings.config.active = false
      await configs.save(settings)
    })
    await post({ host: other.tenantHost(), credential: otherKey }).expect(404)
  })
})
