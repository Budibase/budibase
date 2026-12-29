import { context } from "@budibase/backend-core"
import type {
  Database,
  Screen,
  WithoutDocMetadata,
  WorkspaceApp,
} from "@budibase/types"
import sdk from "../.."
import { projectAssignmentResult } from "../../../utilities/projects"
import { generateScreenID, getScreenParams } from "../../../db/utils"

export async function fetch(
  db: Database = context.getWorkspaceDB(),
  opts?: { repairMissingWorkspaceAppId?: boolean }
): Promise<Screen[]> {
  const screens = (
    await db.allDocs<Screen>(
      getScreenParams(null, {
        include_docs: true,
      })
    )
  ).rows.map(el => el.doc!)

  if (opts?.repairMissingWorkspaceAppId !== false) {
    await repairMissingWorkspaceAppIds(screens)
  }
  return screens
}

export const get = async (screenId: string) => {
  const screen = await context.getWorkspaceDB().tryGet<Screen>(screenId)
  if (screen) await repairMissingWorkspaceAppIds([screen])
  return screen
}

const repairMissingWorkspaceAppIds = async (screens: Screen[]) => {
  // Handling a bug where some screens have missing workspaceAppId (in this case, they are part of the default workspace app)
  const screensWithMissingWorkspaceApp = screens.filter(s => !s.workspaceAppId)
  if (screensWithMissingWorkspaceApp.length) {
    const allWorkspaces = await sdk.workspaceApps.fetch()
    const defaultWorkspaceApp =
      allWorkspaces.find(a => a.isDefault) || allWorkspaces[0]
    if (defaultWorkspaceApp) {
      screensWithMissingWorkspaceApp.forEach(a => {
        a.workspaceAppId = defaultWorkspaceApp._id!
      })
    }
  }
}

export async function create(
  screen: WithoutDocMetadata<Screen>
): Promise<Screen> {
  const db = context.getWorkspaceDB()

  const response = await db.put({ ...screen, _id: generateScreenID() })
  return {
    ...screen,
    _id: response.id,
    _rev: response.rev,
  }
}

export async function update(screen: Screen): Promise<Screen> {
  const db = context.getWorkspaceDB()

  const response = await db.put(screen)
  return {
    ...screen,
    _rev: response.rev,
  }
}

export const saveWithProjects = async ({
  screen,
  app,
  previousScreen,
}: {
  screen: Screen
  app: WorkspaceApp
  previousScreen?: Screen
}) => {
  const savedScreen = !screen._id ? await create(screen) : await update(screen)

  // Screens don't carry their own projectIds - resources they reference
  // (e.g. a button that triggers an automation) are attributed to the owning
  // workspace app in the dependency graph, so propagate from there.
  const projectAssignment = await projectAssignmentResult(
    sdk.projects.propagateProjectDependencyChanges({
      rootResourceId: app._id!,
      currentProjectIds: app.projectIds,
      previousProjectIds: app.projectIds,
      previousResource:
        previousScreen?.workspaceAppId === app._id ? previousScreen : undefined,
      savedResource: savedScreen,
    })
  )

  return { savedScreen, projectAssignment }
}
