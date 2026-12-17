import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js"
import { cache, context, features, Header } from "@budibase/backend-core"
import { FeatureFlag, UserStatus, type UserCtx } from "@budibase/types"
import { isDevWorkspaceID, WorkspaceStatus } from "../../db/utils"
import { isApiKey } from "../../middleware/utils"
import { createMcpServer } from "../../mcp/server"

const matchesTenantHost = (ctx: UserCtx) => {
  if (!context.isMultiTenant()) {
    return true
  }
  const platform = URL.parse(context.getPlatformURL())
  const hostname = ctx.get("Host").split(":")[0].toLowerCase()
  return (
    !!platform && hostname === `${context.getTenantId()}.${platform.hostname}`
  )
}

const hasMcpCredentials = (ctx: UserCtx) => {
  const apiKey = ctx.get(Header.API_KEY)
  const authorization = ctx.get(Header.AUTHORIZATION)
  return apiKey ? !authorization : /^Bearer [^\s,]+$/i.test(authorization)
}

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

  if (ctx.headers.origin !== undefined || !matchesTenantHost(ctx)) {
    ctx.status = 403
    return
  }

  if (!hasMcpCredentials(ctx)) {
    ctx.set("WWW-Authenticate", "Bearer")
    ctx.status = 401
    return
  }

  const { user } = ctx
  const tenantId = context.getTenantId()
  if (
    !isApiKey(ctx) ||
    ctx.internal ||
    !user?._id ||
    user.status === UserStatus.INACTIVE ||
    user.tenantId !== tenantId ||
    context.getTenantIDFromWorkspaceID(workspaceId) !== tenantId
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

  const server = createMcpServer()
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
