import { createHash, timingSafeEqual } from "node:crypto"
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js"
import { context, env } from "@budibase/backend-core"
import type { Ctx } from "@budibase/types"
import { isDevWorkspaceID } from "../../db/utils"
import {
  componentCatalogInput,
  getComponentCatalog,
} from "../../mcp/componentCatalog"
import {
  appInput,
  createApp,
  createAppInput,
  createScreen,
  createScreenInput,
  createTable,
  createTableInput,
  getAppStructure,
  getScreen,
  getTable,
  inspectWorkspace,
  screenInput,
  tableInput,
  updateScreen,
  updateScreenInput,
  updateTable,
  updateTableInput,
} from "../../mcp/workspaceAssets"

const digest = (value: string) =>
  new Uint8Array(createHash("sha256").update(value).digest())

export const handleMcpRequest = async (ctx: Ctx) => {
  const workspaceId = process.env.BUDIBASE_MCP_SPIKE_WORKSPACE_ID
  const secret = process.env.BUDIBASE_MCP_SPIKE_TOKEN
  if (
    !env.SELF_HOSTED ||
    !workspaceId ||
    !isDevWorkspaceID(workspaceId) ||
    !secret ||
    secret.length < 32
  ) {
    return ctx.throw(404)
  }
  // This spike serves CLI clients only. Reject browser-originated RPC requests.
  if (ctx.get("Origin")) {
    return ctx.throw(403)
  }
  if (
    !timingSafeEqual(
      digest(ctx.get("Authorization")),
      digest(`Bearer ${secret}`)
    )
  ) {
    ctx.set("WWW-Authenticate", "Bearer")
    return ctx.throw(401)
  }

  const server = new McpServer({
    name: "budibase-workspace",
    version: "0.1.0",
  })
  const transport = new StreamableHTTPServerTransport({
    enableJsonResponse: true,
  })

  const run = async (operation: string, action: () => Promise<object>) => {
    try {
      const result = await context.doInWorkspaceContext(workspaceId, action)
      console.log("Budibase MCP tool completed", { operation, workspaceId })
      return {
        content: [{ type: "text" as const, text: JSON.stringify(result) }],
      }
    } catch (error) {
      console.log("Budibase MCP tool failed", { operation, workspaceId })
      const message = error instanceof Error ? error.message : "Tool failed."
      return {
        isError: true,
        content: [{ type: "text" as const, text: message }],
      }
    }
  }

  server.registerTool(
    "inspect_workspace",
    {
      description:
        "List apps, screens, and native tables in the configured development workspace.",
    },
    () => run("inspect_workspace", inspectWorkspace)
  )
  server.registerTool(
    "get_app_structure",
    {
      description: "List an app's screens and Builder links.",
      inputSchema: appInput,
    },
    input => run("get_app_structure", () => getAppStructure(input))
  )
  server.registerTool(
    "get_screen",
    {
      description: "Read a screen's component tree, settings, and revision.",
      inputSchema: screenInput,
    },
    input => run("get_screen", () => getScreen(input))
  )
  server.registerTool(
    "get_table",
    {
      description: "Read a native table's schema and revision.",
      inputSchema: tableInput,
    },
    input => run("get_table", () => getTable(input))
  )
  server.registerTool(
    "update_table",
    {
      description:
        "Apply add_column or remove_column patches to a native table. Supports optional text, number, and boolean columns. Removing a column deletes its stored values.",
      inputSchema: updateTableInput,
    },
    input => run("update_table", () => updateTable(input))
  )
  server.registerTool(
    "update_screen",
    {
      description:
        "Apply update_component patches by component ID. Settings are shallow-merged, so supply the complete value for any setting you change. Inspect the screen first to see the current settings.",
      inputSchema: updateScreenInput,
    },
    input => run("update_screen", () => updateScreen(input))
  )

  server.registerTool(
    "create_app",
    {
      description:
        "Create an app in the configured development workspace. Supply a name and a URL path starting with '/', such as /request-tracker.",
      inputSchema: createAppInput,
    },
    input => run("create_app", () => createApp(input))
  )
  server.registerTool(
    "create_table",
    {
      description:
        "Create a native Budibase table with text (string), number, or boolean columns.",
      inputSchema: createTableInput,
    },
    input => run("create_table", () => createTable(input))
  )
  server.registerTool(
    "get_component_catalog",
    {
      description:
        "Discover standard components without creating an app. Omit types to list component IDs and names. Pass full IDs in types to get settings, defaults, and create_screen examples where available.",
      inputSchema: componentCatalogInput,
    },
    input => run("get_component_catalog", () => getComponentCatalog(input))
  )
  server.registerTool(
    "create_screen",
    {
      description:
        "Create a screen in an existing app with an ordered list of standard components. Use parentKey to nest under an earlier component. Use get_component_catalog to discover component IDs, settings, and examples. For a table-backed Form Block use @budibase/standard-components/formblock with settings dataSource {type: table, tableId, resourceId}, actionType Create, and fields [{name, active}].",
      inputSchema: createScreenInput,
    },
    input => run("create_screen", () => createScreen(input))
  )

  await server.connect(transport)
  ctx.respond = false
  try {
    await transport.handleRequest(ctx.req, ctx.res, ctx.request.body)
  } finally {
    await server.close()
  }
}
