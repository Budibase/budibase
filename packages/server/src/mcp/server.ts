import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { validate as isValidUUID } from "uuid"
import { logging } from "@budibase/backend-core"
import { inspectWorkspace } from "./tools/workspace"

export const createMcpServer = ({
  workspaceId,
  userId,
}: {
  workspaceId: string
  userId: string | undefined
}) => {
  const server = new McpServer({
    name: "budibase-workspace",
    version: "0.1.0",
  })

  const operation = "inspect_workspace"
  server.registerTool(
    operation,
    {
      description:
        "List apps, screens with their app IDs and Builder links, and native tables in the development workspace selected by the URL.",
    },
    async () => {
      const details = { operation, workspaceId, userId }
      try {
        const result = await inspectWorkspace()
        console.log("Budibase MCP tool completed", details)
        return { content: [{ type: "text", text: JSON.stringify(result) }] }
      } catch (error) {
        console.error("Budibase MCP tool failed", details, error)
        const correlationId = logging.correlation.getId()
        const text = isValidUUID(correlationId)
          ? `Workspace inspection failed. Reference: ${correlationId}`
          : "Workspace inspection failed."
        return { isError: true, content: [{ type: "text", text }] }
      }
    }
  )
  return server
}
