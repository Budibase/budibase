import Router from "@koa/router"
import { handleMcpRequest } from "../controllers/mcp"

const router: Router = new Router()

router.all("/api/mcp", handleMcpRequest)

export default router
