import { HTTPError } from "@budibase/backend-core"
import { projectAssignmentResult } from "../projects/results"
import sdk from "../.."

export const createForTable = async ({
  tableId: requestedTableId,
  name,
}: {
  tableId: string
  name: string
}) => {
  const { tableId, createdAction, automation, projectAssignment } =
    await sdk.projects.doWithProjectAssignmentsLock(async () => {
      const table = await sdk.tables.getTable(requestedTableId)
      if (!table) {
        throw new HTTPError("Not Found", 404)
      }
      const tableId = table._id!

      const { action: createdAction, automation } = await sdk.rowActions.create(
        tableId,
        {
          name,
        }
      )

      const projectAssignment = await projectAssignmentResult(
        sdk.projects.propagateProjectIdsToDependencyIds({
          dependencyIds: [createdAction.automationId],
          projectIds: table.projectIds || [],
        })
      )

      return { tableId, createdAction, automation, projectAssignment }
    })
  await sdk.automations.emitCreated(automation)
  return { tableId, createdAction, projectAssignment }
}
