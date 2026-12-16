import * as controller from "../controllers/mcp"
import { publicRoutes } from "./endpointGroups"

publicRoutes.post("/mcp", controller.handleMcpRequest)
