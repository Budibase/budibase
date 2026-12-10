import * as controller from "../controllers/plugin"
import { adminRoutes } from "./endpointGroups"

adminRoutes
  .post("/api/plugin/upload", controller.upload)
  .post("/api/plugin", controller.create)
  .get("/api/plugin", controller.fetch)
  .delete("/api/plugin/:pluginId", controller.destroy)
  .get("/api/plugin/updates", controller.checkUpdates)
  .post("/api/plugin/updates", controller.applyUpdates)
