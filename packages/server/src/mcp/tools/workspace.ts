import { z } from "zod"
import { context } from "@budibase/backend-core"
import { InternalTable, type Screen } from "@budibase/types"
import sdk from "../../sdk"
import { tableSummary } from "./tables"

export const inspectWorkspaceOutputSchema = z.object({
  apps: z.array(z.object({ appId: z.string(), name: z.string() })),
  screens: z.array(
    z.object({
      screenId: z.string(),
      screenRevision: z.string().optional(),
      appId: z.string(),
      name: z.string().optional(),
      route: z.string(),
      builderPath: z.string(),
    })
  ),
  tables: z.array(
    z.object({
      tableId: z.string(),
      tableRevision: z.string().optional(),
      name: z.string(),
    })
  ),
})

export const screenSummary = (screen: Screen) => ({
  screenId: screen._id,
  screenRevision: screen._rev,
  appId: screen.workspaceAppId,
  name: screen.name,
  route: screen.routing.route,
  builderPath: `/builder/workspace/${context.getWorkspaceId()}/design/${screen.workspaceAppId}/${screen._id}`,
})

export const inspectWorkspace = async () => {
  const [apps, workspaceScreens, tables] = await Promise.all([
    sdk.workspaceApps.fetch(),
    sdk.screens.fetch(),
    sdk.tables.getAllInternalTables(),
  ])
  return {
    apps: apps.map(app => ({ appId: app._id, name: app.name })),
    screens: workspaceScreens.map(screenSummary),
    tables: tables
      .filter(table => table._id !== InternalTable.USER_METADATA)
      .map(tableSummary),
  }
}
