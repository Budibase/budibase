import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { validate as isValidUUID } from "uuid"
import { logging } from "@budibase/backend-core"
import {
  inspectWorkspace,
  inspectWorkspaceOutputSchema,
} from "./tools/workspace"

export const createMcpServer = () => {
  const server = new McpServer({
    name: "budibase-workspace",
    version: "0.1.0",
  })

  const operation = "inspect_workspace"
  server.registerTool(
    operation,
    {
      outputSchema: inspectWorkspaceOutputSchema,
      annotations: { readOnlyHint: true },
      description:
        "List apps, screens with their app IDs and Builder links, and native tables in the development workspace selected by the URL.",
    },
    async () => {
      try {
        const result = await inspectWorkspace()
        console.log("Budibase MCP tool completed", { operation })
        return {
          structuredContent: result,
          content: [{ type: "text", text: JSON.stringify(result) }],
        }
      } catch (error) {
        console.error("Budibase MCP tool failed", { operation }, error)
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
