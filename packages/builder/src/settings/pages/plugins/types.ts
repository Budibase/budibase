import type { Plugin } from "@budibase/types"

// A plugin as the table shows it, with the apps that use it
export interface PluginTableRow extends Plugin {
  usedInApps: string[]
  usedInAppsLabel: string
}
