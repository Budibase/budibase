import { constants, context, features } from "@budibase/backend-core"
import { isDevWorkspaceID } from "../db/utils"

const tenantForHost = (host: string) => {
  if (!context.isMultiTenant()) {
    return constants.DEFAULT_TENANT_ID
  }
  const platform = URL.parse(context.getPlatformURL())
  const hostname = host.split(":")[0].toLowerCase()
  const tenantId = hostname.split(".")[0]
  if (
    platform &&
    /^[a-z0-9-]+$/.test(tenantId) &&
    hostname === `${tenantId}.${platform.hostname}`
  ) {
    return tenantId
  }
}

export const findMcpWorkspaceBinding = (host: string) => {
  const tenantId = tenantForHost(host)
  if (!tenantId) {
    return
  }

  // Only deployment flags may grant access. Never consult user overrides or cookies.
  const flags = features
    .getEnvFlags()
    .filter(flag => flag.tenantId === tenantId || flag.tenantId === "*")
  const disabled = new Set(
    flags.filter(flag => !flag.value).map(flag => flag.key)
  )
  if (disabled.has("MCP")) {
    return
  }
  const bindings = flags.filter(
    flag =>
      flag.tenantId === tenantId &&
      flag.value &&
      flag.key.startsWith("MCP=") &&
      !disabled.has(flag.key)
  )
  if (bindings.length !== 1) {
    return
  }
  const workspaceId = bindings[0].key.slice("MCP=".length)
  if (
    /^[a-z0-9_-]+$/.test(workspaceId) &&
    isDevWorkspaceID(workspaceId) &&
    context.getTenantIDFromWorkspaceID(workspaceId) === tenantId
  ) {
    return { tenantId, workspaceId }
  }
}
