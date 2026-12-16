import type { Next } from "koa"
import { cache, context, Header, users } from "@budibase/backend-core"
import {
  LoginMethod,
  UserStatus,
  type BBContext,
  type Ctx,
} from "@budibase/types"
import { WorkspaceStatus } from "../db/utils"
import { getMcpWorkspaceBindings } from "../mcp/configuration"

export const validateMcpRequest = async (ctx: Ctx, next: Next) => {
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
  ctx.appId = binding.workspaceId
  return next()
}

export const authorizeMcpWorkspace = async (ctx: BBContext, next: Next) => {
  const workspaceId = ctx.appId
  const tenantId = context.getTenantIDFromWorkspaceID(workspaceId)
  const { user } = ctx
  if (
    !ctx.isAuthenticated ||
    ctx.internal ||
    ctx.loginMethod !== LoginMethod.API_KEY ||
    !user?._id ||
    user.status === UserStatus.INACTIVE ||
    user.tenantId !== tenantId ||
    !users.isAdminOrBuilder(user, workspaceId)
  ) {
    ctx.status = 403
    return
  }

  return context.doInWorkspaceContext(workspaceId, async () => {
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
    return next()
  })
}
