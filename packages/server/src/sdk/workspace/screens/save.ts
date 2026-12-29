import { context, HTTPError } from "@budibase/backend-core"
import {
  DocumentType,
  type SaveScreenRequest,
  type Screen,
} from "@budibase/types"
import { assertDocumentIdType } from "../../../utilities/documentId"
import { withoutProjectAssignmentResult } from "../projects/results"
import sdk from "../.."

export const save = async (input: SaveScreenRequest) => {
  const db = context.getWorkspaceDB()
  const { navigationLinkLabel, ...screen } =
    withoutProjectAssignmentResult(input)

  if (screen._id) {
    assertDocumentIdType(screen._id, DocumentType.SCREEN)
  }

  const isCreation = !screen._id
  const { savedScreen, projectAssignment } =
    await sdk.projects.doWithProjectAssignmentsLock(async () => {
      const owningWorkspaceApp = await sdk.workspaceApps.get(
        screen.workspaceAppId
      )
      if (!owningWorkspaceApp) {
        throw new HTTPError("Workspace app id not valid", 400)
      }

      const storedScreen =
        screen._id && screen._rev ? await db.get<Screen>(screen._id) : undefined
      // Fetch applies the existing default-app repair for ownerless screens.
      const previousScreen =
        storedScreen && !storedScreen.workspaceAppId
          ? (await sdk.screens.fetch()).find(
              ({ _id }) => _id === storedScreen._id
            )
          : storedScreen

      const savedScreen = isCreation
        ? await sdk.screens.create(screen)
        : await sdk.screens.update(screen)

      const projectAssignment = await sdk.projects.propagateSavedResource({
        owner: owningWorkspaceApp,
        previousResource:
          previousScreen?.workspaceAppId === owningWorkspaceApp._id
            ? previousScreen
            : undefined,
        savedResource: savedScreen,
      })

      if (screen.routing.homeScreen) {
        await sdk.screens.ensureHomepageUniqueness(screen)
      }

      if (navigationLinkLabel && isCreation) {
        await sdk.navigation.addLink({
          label: navigationLinkLabel,
          url: screen.routing.route,
          roleId: screen.routing.roleId,
          workspaceAppId: screen.workspaceAppId,
        })
      }
      return { savedScreen, projectAssignment }
    })

  return {
    screen,
    savedScreen,
    projectAssignment,
    isCreation,
    navigationLinkLabel,
  }
}
