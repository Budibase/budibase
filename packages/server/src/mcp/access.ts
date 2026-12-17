import type { Next } from "koa"
import { cache, context, features, Header } from "@budibase/backend-core"
import {
  FeatureFlag,
  LoginMethod,
  UserStatus,
  type UserCtx,
} from "@budibase/types"
import { isDevWorkspaceID, WorkspaceStatus } from "../db/utils"

const hasMcpCredentials = (ctx: UserCtx) => {
  const apiKey = ctx.get(Header.API_KEY)
  const authorization = ctx.get(Header.AUTHORIZATION)
  return apiKey ? !authorization : /^Bearer [^\s,]+$/i.test(authorization)
}

export const mcpPath = "/mcp/:workspaceId"

export const requireMcpAccess = async (ctx: UserCtx, next: Next) => {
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
  const tenantId = context.getTenantId()
  if (context.isMultiTenant()) {
    const platform = URL.parse(context.getPlatformURL())
    const hostname = ctx.get("Host").split(":")[0].toLowerCase()
    if (!platform || hostname !== `${tenantId}.${platform.hostname}`) {
      ctx.status = 403
      return
    }
  }
  if (ctx.headers.origin !== undefined) {
    ctx.status = 403
    return
  }

  if (!hasMcpCredentials(ctx)) {
    ctx.set("WWW-Authenticate", "Bearer")
    ctx.status = 401
    return
  }

  const { user } = ctx
  if (
    !ctx.isAuthenticated ||
    ctx.internal ||
    ctx.loginMethod !== LoginMethod.API_KEY ||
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

  return next()
}
