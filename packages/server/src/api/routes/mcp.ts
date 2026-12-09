import { createHash, timingSafeEqual } from "node:crypto"
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js"
import { context, env } from "@budibase/backend-core"
import type { Ctx } from "@budibase/types"
import { isDevWorkspaceID } from "../../db/utils"
import {
  addFormField,
  appInput,
  createInput,
  createRequestApp,
  editInput,
  getRequestApp,
  listRequestApps,
} from "../../mcp/requestForms"
import { publicRoutes } from "./endpointGroups"

const digest = (value: string) =>
  new Uint8Array(createHash("sha256").update(value).digest())

publicRoutes.post("/api/mcp", async (ctx: Ctx) => {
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
        "List request apps created by MCP in the configured development workspace.",
    },
    () =>
      run("inspect_workspace", async () => ({ apps: await listRequestApps() }))
  )
  server.registerTool(
    "create_request_app",
    {
      description:
        "Create a request app with one native table and one submission form. All fields are text.",
      inputSchema: createInput,
    },
    input => run("create_request_app", () => createRequestApp(input))
  )
  server.registerTool(
    "get_app_structure",
    {
      description:
        "Read a request app's table fields, screen revision and Builder link.",
      inputSchema: appInput,
    },
    input => run("get_app_structure", () => getRequestApp(input))
  )
  server.registerTool(
    "add_form_field",
    {
      description:
        "Add an optional text field to the existing request table and form. Get the current screen revision first.",
      inputSchema: editInput,
    },
    input => run("add_form_field", () => addFormField(input))
  )

  await server.connect(transport)
  ctx.respond = false
  try {
    await transport.handleRequest(ctx.req, ctx.res, ctx.request.body)
  } finally {
    await server.close()
  }
})
