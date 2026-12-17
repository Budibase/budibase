import { mcpPath } from "../../mcp/access"
import * as controller from "../controllers/mcp"
import { publicRoutes } from "./endpointGroups"

publicRoutes.post(mcpPath, controller.handleMcpRequest)
