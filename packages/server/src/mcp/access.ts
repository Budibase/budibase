import { cache, context, Header, users } from "@budibase/backend-core"
import { LoginMethod, UserStatus, type UserCtx } from "@budibase/types"
import { WorkspaceStatus } from "../db/utils"
import { workspaceMigrations } from "../middleware/workspaceMigrations"
import { processUser } from "../utilities/global"
import { findMcpWorkspaceBinding } from "./configuration"

const hasMcpCredentials = (ctx: UserCtx) => {
  const apiKey = ctx.get(Header.API_KEY)
  const authorization = ctx.get(Header.AUTHORIZATION)
  return apiKey ? !authorization : /^Bearer [^\s,]+$/i.test(authorization)
}

export const withMcpWorkspace = async ({
  ctx,
  next,
}: {
  ctx: UserCtx
  next: () => Promise<void>
}) => {
  const binding = findMcpWorkspaceBinding(ctx.get("Host"))
  if (!binding) {
    ctx.status = 404
    return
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
    return next()
  }
  return context.doInWorkspaceContext(workspaceId, async () => {
    ctx.appId = workspaceId
    return workspaceMigrations(ctx, next)
  })
}
