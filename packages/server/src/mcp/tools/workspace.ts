import { z } from "zod"
import { context } from "@budibase/backend-core"
import type { Screen, Table } from "@budibase/types"
import sdk from "../../sdk"
import type { BuilderTables } from "../../sdk/workspace/tables/builder"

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

export const tableSummary = (table: Table) => ({
  tableId: table._id,
  tableRevision: table._rev,
  name: table.name,
})

export const inspectWorkspace = async (nativeTables: BuilderTables) => {
  const [apps, workspaceScreens, tables] = await Promise.all([
    sdk.workspaceApps.fetch(),
    sdk.screens.fetch(),
    nativeTables.list(),
  ])
  return {
    apps: apps.map(app => ({ appId: app._id, name: app.name })),
    screens: workspaceScreens.map(screenSummary),
    tables: tables.map(tableSummary),
  }
}
