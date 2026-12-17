import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js"
import { context } from "@budibase/backend-core"
import type { UserCtx } from "@budibase/types"
import { withMcpWorkspace } from "../../mcp/access"
import { createMcpServer } from "../../mcp/server"

export const handleMcpRequest = (ctx: UserCtx) =>
  withMcpWorkspace({ ctx, next: () => serveMcp(ctx) })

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
