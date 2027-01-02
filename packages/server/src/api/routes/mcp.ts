import * as controller from "../controllers/mcp"
import { builderAdminRoutes } from "./endpointGroups"

builderAdminRoutes.post("/mcp/:workspaceId", controller.handleMcpRequest)
