import { createHash, timingSafeEqual } from "node:crypto"
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js"
import { context, env } from "@budibase/backend-core"
import type { Ctx } from "@budibase/types"
import { isDevWorkspaceID } from "../../db/utils"
import {
  appInput,
  getRequestApp,
  listRequestApps,
  updateScreen,
  updateScreenInput,
  updateTable,
  updateTableInput,
} from "../../mcp/requestForms"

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
    name: "budibase-request-forms",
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
        "List existing request apps in the configured development workspace.",
    },
    () =>
      run("inspect_workspace", async () => ({ apps: await listRequestApps() }))
  )
  server.registerTool(
    "get_app_structure",
    {
      description:
        "Read the table and screen IDs and revisions, the table columns, and the form component ID and field bindings.",
      inputSchema: appInput,
    },
    input => run("get_app_structure", () => getRequestApp(input))
  )
  server.registerTool(
    "update_table",
    {
      description:
        "Apply typed patches to a native request table. add_column adds optional text. remove_column drops an optional text column and its stored values after its form binding is removed.",
      inputSchema: updateTableInput,
    },
    input => run("update_table", () => updateTable(input))
  )
  server.registerTool(
    "update_screen",
    {
      description:
        "Apply typed patches to a request screen. bind_form_field adds a field for an existing table column. unbind_form_field removes the field from the form and keeps its table column.",
      inputSchema: updateScreenInput,
    },
    input => run("update_screen", () => updateScreen(input))
  )

  await server.connect(transport)
  ctx.respond = false
  try {
    await transport.handleRequest(ctx.req, ctx.res, ctx.request.body)
  } finally {
    await server.close()
  }
}
