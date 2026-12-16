import Router from "@koa/router"
import { auth, middleware } from "@budibase/backend-core"
import { middleware as pro } from "@budibase/pro"
import { cleanupMiddleware } from "../../middleware/cleanup"
import {
  authorizeMcpWorkspace,
  validateMcpRequest,
} from "../../middleware/mcpAccess"
import { workspaceMigrations } from "../../middleware/workspaceMigrations"
import { handleMcpRequest } from "../controllers/mcp"

const router: Router = new Router()

router.all(
  "/api/mcp",
  validateMcpRequest,
  auth.buildAuthMiddleware([]),
  authorizeMcpWorkspace,
  middleware.activeTenant(),
  pro.licensing(),
  workspaceMigrations,
  cleanupMiddleware,
  handleMcpRequest
)

export default router
