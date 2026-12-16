import { context, features } from "@budibase/backend-core"
import { isDevWorkspaceID } from "../db/utils"

interface McpWorkspaceBinding {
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

export const getMcpWorkspaceBindings = ():
  | McpWorkspaceBinding[]
  | undefined => {
  const flags = getWorkspaceFlags()
  if (!flags.length) {
    return []
  }
  if (context.isMultiTenant() && !URL.parse(context.getPlatformURL())) {
    return
  }
  const bindings: McpWorkspaceBinding[] = []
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
