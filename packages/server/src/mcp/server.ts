import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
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
        "List apps, screens with their app IDs and Builder links, and native tables in the configured development workspace.",
    },
    async () => {
      const details = { operation, workspaceId, userId }
      try {
        const result = await inspectWorkspace()
        console.log("Budibase MCP tool completed", details)
        return { content: [{ type: "text", text: JSON.stringify(result) }] }
      } catch (error) {
        console.error("Budibase MCP tool failed", details, error)
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: "Tool failed. Inspect the workspace before retrying.",
            },
          ],
        }
      }
    }
  )
  return server
}
