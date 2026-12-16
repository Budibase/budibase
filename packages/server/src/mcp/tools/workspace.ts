import { z } from "zod"
import { context } from "@budibase/backend-core"
import { InternalTable, type Screen, type Table } from "@budibase/types"
import sdk from "../../sdk"
import { McpToolError } from "../toolError"

export const id = z.string().min(1)
export const assetName = z.string().trim().min(1)

export const screens = () =>
  sdk.screens.fetch(undefined, { repairMissingWorkspaceAppId: false })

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

const nativeTables = async () =>
  (await sdk.tables.getAllInternalTables()).filter(
    table => table._id !== InternalTable.USER_METADATA
  )

export const findTable = async (tableId: string) => {
  const table = (await nativeTables()).find(table => table._id === tableId)
  if (!table) {
    throw new McpToolError(
      "Native table not found in the configured workspace."
    )
  }
  return table
}

export const inspectWorkspace = async () => {
  const [apps, workspaceScreens, tables] = await Promise.all([
    sdk.workspaceApps.fetch(),
    screens(),
    nativeTables(),
  ])
  return {
    apps: apps.map(app => ({ appId: app._id, name: app.name })),
    screens: workspaceScreens.map(screenSummary),
    tables: tables.map(tableSummary),
  }
}
