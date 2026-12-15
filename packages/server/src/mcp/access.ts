import type { Next } from "koa"
import { cache, context, features, Header, users } from "@budibase/backend-core"
import {
  LoginMethod,
  UserStatus,
  type BBContext,
  type Ctx,
} from "@budibase/types"
import { isDevWorkspaceID, WorkspaceStatus } from "../db/utils"

interface McpBinding {
  tenantId: string
  workspaceId: string
}

// Only deployment flags may grant access. Never consult user overrides or cookies.
const getWorkspaceFlags = () => {
  const flags = features.getEnvFlags()
  const disabled = new Set(
    flags
      .filter(flag => !flag.value)
      .map(flag => `${flag.tenantId}:${flag.key}`)
  )
  return flags.filter(
    ({ tenantId, key, value }) =>
      value &&
      key.startsWith("MCP=") &&
      !disabled.has("*:MCP") &&
      !disabled.has(`${tenantId}:MCP`) &&
      !disabled.has(`${tenantId}:${key}`) &&
      !disabled.has(`*:${key}`)
  )
}

export const getMcpBindings = (): McpBinding[] | undefined => {
  const flags = getWorkspaceFlags()
  if (!flags.length) {
    return []
  }
  if (context.isMultiTenant() && !URL.parse(context.getPlatformURL())) {
    return
  }
  const bindings: McpBinding[] = []
  const tenants = new Set<string>()
  for (const { tenantId, key } of flags) {
    const workspaceId = key.slice("MCP=".length)
    if (
      !workspaceId ||
      !/^[a-z0-9-]+$/.test(tenantId) ||
      !isDevWorkspaceID(workspaceId) ||
      !/^[a-z0-9_-]+$/.test(workspaceId) ||
      context.getTenantIDFromWorkspaceID(workspaceId) !== tenantId ||
      tenants.has(tenantId)
    ) {
      return
    }
    tenants.add(tenantId)
    bindings.push({ tenantId, workspaceId })
  }
  return bindings
}

export const mcpEndpoint = async (ctx: Ctx, next: Next) => {
  const bindings = getMcpBindings()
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

export const mcpAccess = async (ctx: BBContext, next: Next) => {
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
