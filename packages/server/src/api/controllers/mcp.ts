import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js"
import { cache, context, features } from "@budibase/backend-core"
import { FeatureFlag, UserStatus, type UserCtx } from "@budibase/types"
import { isDevWorkspaceID, WorkspaceStatus } from "../../db/utils"
import { isApiKey } from "../../middleware/utils"
import { createMcpServer } from "../../mcp/server"

export const handleMcpRequest = async (ctx: UserCtx) => {
  const { workspaceId } = ctx.params
  if (
    !context.isTenantIdSet() ||
    !/^[a-z0-9_-]+$/.test(workspaceId) ||
    !isDevWorkspaceID(workspaceId) ||
    !(await features.isEnabledWithoutOverrides(FeatureFlag.MCP))
  ) {
    ctx.status = 404
    return
  }

  // The MCP MVP trusts no browser origins to guard against DNS rebinding.
  if (ctx.headers.origin !== undefined) {
    ctx.status = 403
    return
  }

  const tenantId = context.getTenantId()
  if (
    !isApiKey(ctx) ||
    ctx.internal ||
    !ctx.user._id ||
    ctx.user.tenantId !== tenantId ||
    context.getTenantIDFromWorkspaceID(workspaceId) !== tenantId ||
    ctx.user.status === UserStatus.INACTIVE
  ) {
    ctx.status = 403
    return
  }

  const metadata = await cache.workspace.getWorkspaceMetadata(workspaceId)
  if (
    !("appId" in metadata) ||
    metadata.appId !== workspaceId ||
    metadata.tenantId !== tenantId ||
    metadata.status !== WorkspaceStatus.DEV
  ) {
    ctx.status = 404
    return
  }

  const server = createMcpServer({ userId: ctx.user._id, workspaceId })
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
