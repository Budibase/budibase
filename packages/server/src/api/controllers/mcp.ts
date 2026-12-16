import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js"
import { cache, context, Header, users } from "@budibase/backend-core"
import { LoginMethod, UserStatus, type UserCtx } from "@budibase/types"
import { WorkspaceStatus } from "../../db/utils"
import { getMcpWorkspaceBindings } from "../../mcp/configuration"
import { createMcpServer } from "../../mcp/server"
import { workspaceMigrations } from "../../middleware/workspaceMigrations"
import { processUser } from "../../utilities/global"

export const handleMcpRequest = async (ctx: UserCtx) => {
  const bindings = getMcpWorkspaceBindings()
  if (!bindings?.length) {
    ctx.status = 404
    return
  }
  if (ctx.headers.origin !== undefined) {
    ctx.status = 403
    return
  }
  if (ctx.method !== "POST") {
    ctx.set("Allow", "POST")
    ctx.status = 405
    return
  }

  const apiKey = ctx.get(Header.API_KEY)
  const authorization = ctx.get(Header.AUTHORIZATION)
  const hasBearer = /^Bearer [^\s,]+$/i.test(authorization)
  if ((!apiKey && !hasBearer) || (apiKey && authorization)) {
    ctx.set("WWW-Authenticate", "Bearer")
    ctx.status = 401
    return
  }

  const hostname = ctx.get("Host").split(":")[0].toLowerCase()
  const platform = URL.parse(context.getPlatformURL())
  const binding = context.isMultiTenant()
    ? bindings.find(
        ({ tenantId }) => hostname === `${tenantId}.${platform?.hostname}`
      )
    : bindings[0]
  if (!binding) {
    ctx.status = 404
    return
  }

  const { tenantId, workspaceId } = binding
  const { user } = ctx
  if (
    !ctx.isAuthenticated ||
    ctx.internal ||
    ctx.loginMethod !== LoginMethod.API_KEY ||
    !user?._id ||
    user.status === UserStatus.INACTIVE ||
    user.tenantId !== tenantId ||
    (ctx.appId && ctx.appId !== workspaceId)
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

  const owner = await processUser(user, { appId: workspaceId })
  if (!users.isAdminOrBuilder(owner, workspaceId)) {
    ctx.status = 403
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
