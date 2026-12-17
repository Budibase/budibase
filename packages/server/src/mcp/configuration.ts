import { groupBy } from "lodash"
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

export const getMcpWorkspaceBindings = (): McpWorkspaceBinding[] => {
  const flags = getWorkspaceFlags()
  if (
    !flags.length ||
    (context.isMultiTenant() && !URL.parse(context.getPlatformURL()))
  ) {
    return []
  }
  const bindings: McpWorkspaceBinding[] = []
  const byTenant = groupBy(flags, "tenantId")
  for (const [tenantId, entries] of Object.entries(byTenant)) {
    if (entries.length !== 1 || !/^[a-z0-9-]+$/.test(tenantId)) {
      continue
    }
    const workspaceId = entries[0].key.slice("MCP=".length)
    if (
      !/^[a-z0-9_-]+$/.test(workspaceId) ||
      !isDevWorkspaceID(workspaceId) ||
      context.getTenantIDFromWorkspaceID(workspaceId) !== tenantId
    ) {
      continue
    }
    bindings.push({ tenantId, workspaceId })
  }
  return bindings
}

export const findMcpWorkspaceBinding = ({
  bindings,
  host,
}: {
  bindings: McpWorkspaceBinding[]
  host: string
}) => {
  if (!context.isMultiTenant()) {
    return bindings[0]
  }
  const hostname = host.split(":")[0].toLowerCase()
  const platform = URL.parse(context.getPlatformURL())
  return bindings.find(
    ({ tenantId }) => hostname === `${tenantId}.${platform?.hostname}`
  )
}
