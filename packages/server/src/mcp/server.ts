import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { validate as isValidUUID } from "uuid"
import { z } from "zod"
import { context, logging } from "@budibase/backend-core"
import { ComponentValidationError } from "../sdk/workspace/screens"
import { McpToolError } from "./toolError"
import { createApp, createAppInput } from "./tools/apps"
import {
  getTable,
  saveTable,
  createTableInput,
  tableInput,
  updateTableInput,
} from "./tools/tables"
import {
  inspectWorkspace,
  inspectWorkspaceOutputSchema,
} from "./tools/workspace"

export const createMcpServer = ({
  userId,
  workspaceId,
}: {
  userId: string
  workspaceId: string
}) => {
  const tenantId = context.getTenantId()
  const server = new McpServer({
    name: "budibase-workspace",
    version: "0.1.0",
  })

  const register = <Input>({
    name,
    description,
    inputSchema,
    action,
    ...options
  }: {
    name: string
    description: string
    inputSchema: z.ZodType<Input>
    outputSchema?: z.ZodObject
    annotations?: { readOnlyHint: boolean }
    action: (input: Input) => Promise<Record<string, unknown>>
  }) => {
    server.registerTool(
      name,
      { description, inputSchema, ...options },
      async input => {
        const details = { operation: name }
        try {
          if (
            context.getWorkspaceId() !== workspaceId ||
            context.getTenantId() !== tenantId
          ) {
            throw new McpToolError("Workspace access denied.")
          }
          const result = await action(input)
          console.log("Budibase MCP tool completed", details)
          return {
            structuredContent: result,
            content: [{ type: "text", text: JSON.stringify(result) }],
          }
        } catch (error) {
          if (
            error instanceof McpToolError ||
            error instanceof ComponentValidationError
          ) {
            console.log("Budibase MCP tool failed", details)
            return {
              isError: true,
              content: [{ type: "text", text: error.message }],
            }
          }
          console.error("Budibase MCP tool failed", details, error)
          const correlationId = logging.correlation.getId()
          const message =
            name === "inspect_workspace"
              ? "Workspace inspection failed."
              : "Tool failed. Inspect the workspace before retrying."
          const text = isValidUUID(correlationId)
            ? `${message} Reference: ${correlationId}`
            : message
          return { isError: true, content: [{ type: "text", text }] }
        }
      }
    )
  }

  register({
    name: "inspect_workspace",
    outputSchema: inspectWorkspaceOutputSchema,
    annotations: { readOnlyHint: true },
    description:
      "List apps, screens with their app IDs and Builder links, and native tables in the development workspace selected by the URL.",
    inputSchema: z.strictObject({}),
    action: inspectWorkspace,
  })
  register({
    name: "get_table",
    description: "Read a native table's schema and revision.",
    inputSchema: tableInput,
    action: getTable,
  })
  register({
    name: "update_table",
    description:
      "Add optional text, number, or boolean columns to a native table using add_column patches.",
    inputSchema: updateTableInput,
    action: input => saveTable({ input, userId }),
  })
  register({
    name: "create_app",
    description:
      "Create an app in the development workspace selected by the URL. Supply a name and a URL path starting with '/'.",
    inputSchema: createAppInput,
    action: createApp,
  })
  register({
    name: "create_table",
    description:
      "Create a native Budibase table with text (string), number, or boolean columns.",
    inputSchema: createTableInput,
    action: input => saveTable({ input, userId }),
  })

  return server
}
