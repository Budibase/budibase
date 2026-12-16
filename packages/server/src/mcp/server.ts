import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { McpToolError } from "./toolError"
import {
  appInput,
  createApp,
  createAppInput,
  getAppStructure,
} from "./tools/apps"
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
  createTable,
  createTableInput,
  getTable,
  tableInput,
  updateTable,
  updateTableInput,
} from "./tools/tables"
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

  const run = async ({
    operation,
    action,
  }: {
    operation: string
    action: () => Promise<object>
  }) => {
    try {
      const result = await action()
      console.log("Budibase MCP tool completed", {
        operation,
        workspaceId,
        userId,
      })
      return {
        content: [{ type: "text" as const, text: JSON.stringify(result) }],
      }
    } catch (error) {
      console.log("Budibase MCP tool failed", {
        operation,
        workspaceId,
        userId,
      })
      const message =
        error instanceof McpToolError
          ? error.message
          : "Tool failed. Inspect the workspace before retrying."
      return {
        isError: true,
        content: [{ type: "text" as const, text: message }],
      }
    }
  }

  server.registerTool(
    "inspect_workspace",
    {
      description:
        "List apps, screens, and native tables in the configured development workspace.",
    },
    () => run({ operation: "inspect_workspace", action: inspectWorkspace })
  )
  server.registerTool(
    "get_app_structure",
    {
      description: "List an app's screens and Builder links.",
      inputSchema: appInput,
    },
    input =>
      run({
        operation: "get_app_structure",
        action: () => getAppStructure(input),
      })
  )
  server.registerTool(
    "get_screen",
    {
      description: "Read a screen's component tree, settings, and revision.",
      inputSchema: screenInput,
    },
    input => run({ operation: "get_screen", action: () => getScreen(input) })
  )
  server.registerTool(
    "get_table",
    {
      description: "Read a native table's schema and revision.",
      inputSchema: tableInput,
    },
    input => run({ operation: "get_table", action: () => getTable(input) })
  )
  server.registerTool(
    "update_table",
    {
      description:
        "Apply add_column or remove_column patches to a native table. Supports optional text, number, and boolean columns. Removing a column deletes its stored values.",
      inputSchema: updateTableInput,
    },
    input =>
      run({ operation: "update_table", action: () => updateTable(input) })
  )
  server.registerTool(
    "update_screen",
    {
      description:
        "Apply update_component patches by component ID. Settings are shallow-merged, so supply the complete value for any setting you change. Inspect the screen first to see the current settings.",
      inputSchema: updateScreenInput,
    },
    input =>
      run({ operation: "update_screen", action: () => updateScreen(input) })
  )

  server.registerTool(
    "create_app",
    {
      description:
        "Create an app in the configured development workspace. Supply a name and a URL path starting with '/', such as /request-tracker.",
      inputSchema: createAppInput,
    },
    input => run({ operation: "create_app", action: () => createApp(input) })
  )
  server.registerTool(
    "create_table",
    {
      description:
        "Create a native Budibase table with text (string), number, or boolean columns.",
      inputSchema: createTableInput,
    },
    input =>
      run({ operation: "create_table", action: () => createTable(input) })
  )
  server.registerTool(
    "get_component_catalog",
    {
      description:
        "Discover standard components without creating an app. Omit types to list component IDs and names. Pass full IDs in types to get settings, defaults, and create_screen examples where available.",
      inputSchema: componentCatalogInput,
    },
    input =>
      run({
        operation: "get_component_catalog",
        action: () => getComponentCatalog(input),
      })
  )
  server.registerTool(
    "create_screen",
    {
      description:
        "Create a screen in an existing app with an ordered list of standard components. Use parentKey to nest under an earlier component. Use get_component_catalog to discover component IDs, settings, and examples. For a table-backed Form Block use @budibase/standard-components/formblock with settings dataSource {type: table, tableId, resourceId}, actionType Create, and fields [{name, active}].",
      inputSchema: createScreenInput,
    },
    input =>
      run({ operation: "create_screen", action: () => createScreen(input) })
  )

  return server
}
