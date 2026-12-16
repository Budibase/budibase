import { Header } from "@budibase/backend-core"
import { LoginMethod, type UserCtx } from "@budibase/types"
import sdk from "../sdk"
import {
  findMcpWorkspaceBinding,
  getMcpWorkspaceBindings,
} from "./configuration"

const hasMcpCredentials = (ctx: UserCtx) => {
  const apiKey = ctx.get(Header.API_KEY)
  const authorization = ctx.get(Header.AUTHORIZATION)
  return apiKey ? !authorization : /^Bearer [^\s,]+$/i.test(authorization)
}

export const authorizeMcpWorkspace = async (ctx: UserCtx) => {
  const bindings = getMcpWorkspaceBindings()
  if (!bindings.length) {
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

  const binding = findMcpWorkspaceBinding({ bindings, host: ctx.get("Host") })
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
    user.tenantId !== tenantId ||
    (ctx.appId && ctx.appId !== workspaceId)
  ) {
    ctx.status = 403
    return
  }

  const tables = await sdk.tables.forBuilder({ user, workspaceId })
  return { workspaceId, tables }
}
