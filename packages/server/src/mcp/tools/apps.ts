import { z } from "zod"
import { DefaultNewAppFontFamily } from "@budibase/shared-core"
import { defaultAppNavigator } from "../../constants/definitions"
import sdk from "../../sdk"
import { projectAssignmentResult } from "../../utilities/projects"
import { resourceIdSchema, resourceNameSchema } from "../schemas"
import { McpToolError } from "../toolError"
import { screenSummary } from "./workspace"

export const appInput = z.strictObject({ appId: resourceIdSchema })

export const createAppInput = z.strictObject({
  name: resourceNameSchema,
  url: z.string().regex(/^\/[\w-]+$/),
})

export const getAppStructure = async ({ appId }: z.infer<typeof appInput>) => {
  const app = (await sdk.workspaceApps.fetch()).find(app => app._id === appId)
  if (!app) {
    throw new McpToolError("App not found in the configured workspace.")
  }
  return {
    appId: app._id,
    name: app.name,
    screens: (await sdk.screens.fetch())
      .filter(screen => screen.workspaceAppId === appId)
      .map(screenSummary),
  }
}

const normalizeAppUrl = (url: string) => url.replace(/\/$/, "")

export const createApp = async ({
  name,
  url,
}: z.infer<typeof createAppInput>) =>
  sdk.projects.doWithProjectAssignmentsLock(async () => {
    if (
      (await sdk.workspaceApps.fetch()).some(
        app => normalizeAppUrl(app.url) === normalizeAppUrl(url)
      )
    ) {
      throw new McpToolError(`App URL "${url}" is already in use.`)
    }
    const app = await sdk.workspaceApps.create({
      name,
      url,
      isDefault: false,
      navigation: defaultAppNavigator(name),
      customTheme: { fontFamily: DefaultNewAppFontFamily },
      projectIds: await sdk.projects.resolveProjectIds(undefined),
    })
    await projectAssignmentResult(
      sdk.projects.propagateProjectDependencyChanges({
        rootResourceId: app._id!,
        currentProjectIds: app.projectIds,
        previousProjectIds: [],
        savedResource: app,
      })
    )
    return { appId: app._id, name: app.name, url: app.url }
  })
