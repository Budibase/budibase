import Router from "@koa/router"
import { handleMcpRequest } from "../controllers/mcp"

export const mcpPath = "/api/mcp"
const router: Router = new Router()

router.post(mcpPath, handleMcpRequest)

export default router
