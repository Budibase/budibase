import Router from "@koa/router"
import { endpointGroupList } from "./endpointGroups"
import appBackupRoutes from "./apps/backups"
import mcpRoutes from "./mcp"
import environmentVariableRoutes from "./environmentVariables"

// just need to import routes, they'll include themselves in the
// various groups they need to be included in
import "./ai"
import "./aiAgents"
import "./analytics"
import "./apikeys"
import "./auth"
import "./automation"
import "./escalation"
import "./backup"
import "./chat"
import "./component"
import "./datasource"
import "./debug"
import "./deploy"
import "./dev"
import "./features"
import "./integration"
import "./layout"
import "./metadata"
import "./migrations"
import "./navigation"
import "./oauth2"
import "./ops"
import "./permission"
import "./platformActions"
import "./project"
import "./plugin"
import "./query"
import "./recaptcha"
import "./resource"
import "./restTemplate"
import "./role"
import "./routing"
import "./row"
import "./rowAction"
import "./screen"
import "./table"
import "./templates"
import "./user"
import "./view"
import "./webhook"
import "./workspace"
import "./workspaceApp"
import "./workspaceHome"
import "./workspaceFavourites"

export { default as assetRoutes } from "./assets"
export { mcpPath } from "./mcp"
export { default as publicRoutes } from "./public"
export { default as staticRoutes } from "./static"
const endpoints = endpointGroupList.listAllEndpoints()

const appRoutes = new Router()
for (let endpoint of endpoints) {
  endpoint.apply(appRoutes)
}

export const mainRoutes: Router[] = [
  appRoutes,
  appBackupRoutes,
  environmentVariableRoutes,
  mcpRoutes,
]
