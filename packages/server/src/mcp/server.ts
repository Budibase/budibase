import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { z } from "zod"
import {
  TableInputError,
  type BuilderTables,
} from "../sdk/workspace/tables/builder"
import { McpToolError } from "./toolError"
import { createApp, createAppInput } from "./tools/apps"
import { componentCatalogInput, getComponentCatalog } from "./tools/components"
import {
  createScreen,
  createScreenInput,
  getScreen,
  screenInput,
  updateScreen,
  updateScreenInput,
} from "./tools/screens"
import {
  tableTools,
  createTableInput,
  tableInput,
  updateTableInput,
} from "./tools/tables"
import { inspectWorkspace } from "./tools/workspace"

export const createMcpServer = ({
  workspaceId,
  userId,
  tables,
}: {
  tables: BuilderTables
  workspaceId: string
  userId: string | undefined
}) => {
  const { createTable, getTable, updateTable } = tableTools(tables)
  const server = new McpServer({
    name: "budibase-workspace",
    version: "0.1.0",
  })

  const register = <Input>({
    name,
    description,
    inputSchema,
    action,
  }: {
    name: string
    description: string
    inputSchema: z.ZodType<Input>
    action: (input: Input) => Promise<object>
  }) => {
    server.registerTool(name, { description, inputSchema }, async input => {
      const details = { operation: name, workspaceId, userId }
      try {
        const result = await action(input)
        console.log("Budibase MCP tool completed", details)
        return { content: [{ type: "text", text: JSON.stringify(result) }] }
      } catch (error) {
        const expected =
          error instanceof McpToolError || error instanceof TableInputError
        if (expected) {
          console.log("Budibase MCP tool failed", details)
        } else {
          console.error("Budibase MCP tool failed", details, error)
        }
        const text = expected
          ? error.message
          : "Tool failed. Inspect the workspace before retrying."
        return { isError: true, content: [{ type: "text", text }] }
      }
    })
  }

  register({
    name: "inspect_workspace",
    description:
      "List apps, screens with their app IDs and Builder links, and native tables in the configured development workspace.",
    inputSchema: z.strictObject({}),
    action: () => inspectWorkspace(tables),
  })
  register({
    name: "get_screen",
    description: "Read a screen's component tree, settings, and revision.",
    inputSchema: screenInput,
    action: getScreen,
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
    action: updateTable,
  })
  register({
    name: "update_screen",
    description:
      "Apply update_component patches by component ID. Settings are shallow-merged, so supply the complete value for any setting you change. Inspect the screen first to see the current settings.",
    inputSchema: updateScreenInput,
    action: input => updateScreen({ ...input, getTable: tables.get }),
  })
  register({
    name: "create_app",
    description:
      "Create an app in the configured development workspace. Supply a name and a URL path starting with '/'.",
    inputSchema: createAppInput,
    action: createApp,
  })
  register({
    name: "create_table",
    description:
      "Create a native Budibase table with text (string), number, or boolean columns.",
    inputSchema: createTableInput,
    action: createTable,
  })
  register({
    name: "get_component_catalog",
    description:
      'List standard component IDs or pass full IDs for settings and defaults. For native tables use { type: "table", tableId, resourceId: tableId }. Field configurations use an array of { name, active } with exact column names from get_table.',
    inputSchema: componentCatalogInput,
    action: getComponentCatalog,
  })
  register({
    name: "create_screen",
    description:
      "Create a screen in an existing app with an ordered list of standard components. Use parentKey to nest under an earlier component. Use get_component_catalog to discover component IDs and settings.",
    inputSchema: createScreenInput,
    action: input => createScreen({ ...input, getTable: tables.get }),
  })

  return server
}
