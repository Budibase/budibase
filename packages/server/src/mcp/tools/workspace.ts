import { z } from "zod"
import { context } from "@budibase/backend-core"
import { InternalTable, type Screen, type Table } from "@budibase/types"
import sdk from "../../sdk"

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

const screenSummary = (screen: Screen) => ({
  screenId: screen._id,
  screenRevision: screen._rev,
  appId: screen.workspaceAppId,
  name: screen.name,
  route: screen.routing.route,
  builderPath: `/builder/workspace/${context.getWorkspaceId()}/design/${screen.workspaceAppId}/${screen._id}`,
})

const tableSummary = (table: Table) => ({
  tableId: table._id,
  tableRevision: table._rev,
  name: table.name,
})

const nativeTables = async () =>
  (await sdk.tables.getAllInternalTables()).filter(
    table => table._id !== InternalTable.USER_METADATA
  )

export const inspectWorkspace = async () => {
  const [apps, workspaceScreens, tables] = await Promise.all([
    sdk.workspaceApps.fetch(),
    sdk.screens.fetch(),
    nativeTables(),
  ])
  return {
    apps: apps.map(app => ({ appId: app._id, name: app.name })),
    screens: workspaceScreens.map(screenSummary),
    tables: tables.map(tableSummary),
  }
}
