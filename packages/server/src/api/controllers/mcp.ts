import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js"
import { context } from "@budibase/backend-core"
import type { UserCtx } from "@budibase/types"
import type { BuilderTables } from "../../sdk/workspace/tables/builder"
import { authorizeMcpWorkspace } from "../../mcp/access"
import { createMcpServer } from "../../mcp/server"
import { workspaceMigrations } from "../../middleware/workspaceMigrations"

export const handleMcpRequest = async (ctx: UserCtx) => {
  const access = await authorizeMcpWorkspace(ctx)
  if (!access) {
    return
  }

  const { workspaceId, tables } = access
  // A matching workspace supplied by the client has already passed migrations.
  if (ctx.appId) {
    return serveMcp({ ctx, tables })
  }

  return context.doInWorkspaceContext(workspaceId, async () => {
    ctx.appId = workspaceId
    return workspaceMigrations(ctx, () => serveMcp({ ctx, tables }))
  })
}

const serveMcp = async ({
  ctx,
  tables,
}: {
  ctx: UserCtx
  tables: BuilderTables
}) => {
  const server = createMcpServer({
    tables,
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
