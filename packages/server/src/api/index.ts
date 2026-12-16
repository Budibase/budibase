import {
  auth,
  env as coreEnv,
  env as envCore,
  middleware,
} from "@budibase/backend-core"
import { middleware as pro } from "@budibase/pro"
import Router from "@koa/router"
import zlib from "zlib"
import { automationQueue } from "../automations"
import { apiEnabled, automationsEnabled } from "../features"
import { getMcpWorkspaceBindings } from "../mcp/configuration"
import { cleanupMiddleware as cleanup } from "../middleware/cleanup"
import { currentWorkspaceMiddleware as currentWorkspace } from "../middleware/currentWorkspace"
import {
  authorizeMcpWorkspace,
  validateMcpRequest,
} from "../middleware/mcpAccess"
import { workspaceMigrations as migrations } from "../middleware/workspaceMigrations"
import { getState } from "../startup"
import {
  assetRoutes,
  mainRoutes,
  mcpPath,
  publicRoutes,
  staticRoutes,
} from "./routes"

export { shutdown } from "./routes/public"
const compress = require("koa-compress")

export const router: Router = new Router()

router.get("/health", async ctx => {
  if (automationsEnabled()) {
    if (!(await automationQueue.getBullQueue().isReady())) {
      ctx.status = 503
      return
    }
  }
  if (getState() !== "ready") {
    ctx.status = 503
    return
  }
  ctx.status = 200
})
router.get("/version", ctx => (ctx.body = envCore.VERSION))

router.use(middleware.errorHandling).use(middleware.featureFlagCookie)

// only add the routes if they are enabled
if (apiEnabled()) {
  router
    .use(
      compress({
        threshold: 2048,
        gzip: {
          flush: zlib.constants.Z_SYNC_FLUSH,
        },
        deflate: {
          flush: zlib.constants.Z_SYNC_FLUSH,
        },
        br: false,
      })
    )
    // re-direct before any middlewares occur
    .redirect("/", "/builder")

  // send assets before middleware
  router.use(assetRoutes.routes())
  router.use(assetRoutes.allowedMethods())

  if (!getMcpWorkspaceBindings()) {
    console.warn(
      "Budibase MCP disabled. Check TENANT_FEATURE_FLAGS and the multi-tenant PLATFORM_URL."
    )
  }

  router
    // Select the deployment workspace before auth and reject disabled MCP requests early.
    .all(mcpPath, validateMcpRequest)
    .use(
      auth.buildAuthMiddleware([], {
        publicAllowed: true,
      })
    )
    .post(mcpPath, authorizeMcpWorkspace)
    // nothing in the server should allow query string tenants
    // the server can be public anywhere, so nowhere should throw errors
    // if the tenancy has not been set, it'll have to be discovered at application layer
    .use(
      auth.buildTenancyMiddleware([], [], {
        noTenancyRequired: true,
      })
    )
    .use(middleware.activeTenant())
    .use(currentWorkspace)
    .use(pro.licensing())

  // Add CSP as soon as possible - depends on licensing and currentApp
  if (!coreEnv.DISABLE_CONTENT_SECURITY_POLICY) {
    router.use(middleware.csp)
  }

  router.use(auth.auditLog).use(migrations).use(cleanup)

  // authenticated routes
  for (let route of mainRoutes) {
    router.use(route.routes())
    router.use(route.allowedMethods())
  }

  router.use(publicRoutes.routes())
  router.use(publicRoutes.allowedMethods())

  // WARNING - static routes will catch everything else after them this must be last
  router.use(staticRoutes.routes())
  router.use(staticRoutes.allowedMethods())
}
