import { z } from "zod"
import sdk from "../../sdk"
import { projectAssignmentWarning } from "../projectAssignment"
import { resourceNameSchema } from "../schemas"
import { McpToolError } from "../toolError"

export const createAppInput = z.strictObject({
  name: resourceNameSchema,
  url: z.string().regex(/^\/[\w-]+$/),
})

const normalizeAppUrl = (url: string) =>
  url.trim().toLowerCase().replace(/\/$/, "")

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
    const { workspaceApp: app, projectAssignment } =
      await sdk.workspaceApps.createWithDefaults({
        name,
        url,
      })
    return {
      appId: app._id,
      name: app.name,
      url: app.url,
      ...projectAssignmentWarning(projectAssignment),
    }
  })
