import { z } from "zod"
import { DefaultNewAppFontFamily } from "@budibase/shared-core"
import { defaultAppNavigator } from "../../constants/definitions"
import sdk from "../../sdk"
import { projectAssignmentResult } from "../../utilities/projects"
import { resourceNameSchema } from "../schemas"
import { McpToolError } from "../toolError"

export const createAppInput = z.strictObject({
  name: resourceNameSchema,
  url: z.string().regex(/^\/[\w-]+$/),
})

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
