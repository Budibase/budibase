import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js"
import { context } from "@budibase/backend-core"
import type { UserCtx } from "@budibase/types"
import { authorizeMcpWorkspace } from "../../mcp/access"
import { createMcpServer } from "../../mcp/server"
import { workspaceMigrations } from "../../middleware/workspaceMigrations"

export const handleMcpRequest = async (ctx: UserCtx) => {
  const workspaceId = await authorizeMcpWorkspace(ctx)
  if (!workspaceId) {
    return
  }

  // A matching workspace supplied by the client has already passed migrations.
  if (ctx.appId) {
    return serveMcp(ctx)
  }

  return context.doInWorkspaceContext(workspaceId, async () => {
    ctx.appId = workspaceId
    return workspaceMigrations(ctx, () => serveMcp(ctx))
  })
}

const serveMcp = async (ctx: UserCtx) => {
  const server = createMcpServer({
    workspaceId: context.getOrThrowWorkspaceId(),
    userId: ctx.user.globalId ?? ctx.user._id,
  })
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  })

  try {
    await server.connect(transport)
    ctx.respond = false
    await transport.handleRequest(ctx.req, ctx.res, ctx.request.body)
  } finally {
    await server.close()
  }
}
