import { HTTPError } from "@budibase/backend-core"
import { DefaultNewAppFontFamily } from "@budibase/shared-core"
import type {
  InsertWorkspaceAppRequest,
  UpdateWorkspaceAppRequest,
  WithoutDocMetadata,
  WorkspaceApp,
} from "@budibase/types"
import { defaultAppNavigator } from "../../../constants/definitions"
import sdk from "../.."

export const duplicateById = async (id: string) =>
  sdk.projects.doWithProjectAssignmentsLock(async () => {
    const workspaceApp = await sdk.workspaceApps.get(id)
    if (!workspaceApp) {
      throw new HTTPError("Not Found", 404)
    }

    const duplicatedApp = await sdk.workspaceApps.duplicate(workspaceApp)
    return { workspaceApp, duplicatedApp }
  })

export const createFromRequest = async (body: InsertWorkspaceAppRequest) =>
  sdk.projects.saveWithProjectAssignments(async () => {
    const projectIds = await sdk.projects.resolveProjectIds(body.projectIds)
    const newWorkspaceApp: WithoutDocMetadata<WorkspaceApp> = {
      name: body.name,
      url: body.url,
      disabled: body.disabled,
      projectIds,
      navigation: defaultAppNavigator(body.name),
      customTheme: {
        fontFamily: DefaultNewAppFontFamily,
      },
      isDefault: false,
    }

    const workspaceApp = await sdk.workspaceApps.create(newWorkspaceApp)
    return { savedResource: workspaceApp }
  })

export const updateFromRequest = async (body: UpdateWorkspaceAppRequest) =>
  sdk.projects.saveWithProjectAssignments(async () => {
    const existingWorkspaceApp = await sdk.workspaceApps.get(body._id)
    if (!existingWorkspaceApp) {
      throw new HTTPError("Not Found", 404)
    }

    const updatedProjectIds = await sdk.projects.resolveUpdatedProjectIds({
      projectIds: body.projectIds,
      currentProjectIds: existingWorkspaceApp.projectIds,
    })

    const workspaceApp = await sdk.workspaceApps.update({
      _id: body._id,
      _rev: body._rev,
      name: body.name,
      url: body.url,
      navigation: body.navigation,
      disabled: body.disabled,
      projectIds: updatedProjectIds,
      // Only overwrite optional theme fields when the client explicitly sent them.
      ...(Object.hasOwn(body, "theme") ? { theme: body.theme } : {}),
      ...(Object.hasOwn(body, "customTheme")
        ? { customTheme: body.customTheme }
        : {}),
    })
    return {
      previousResource: existingWorkspaceApp,
      savedResource: workspaceApp,
    }
  })
