import * as controller from "../controllers/mcp"
import { publicRoutes } from "./endpointGroups"

publicRoutes.post("/api/mcp", controller.handleMcpRequest)
