import sdk from "../.."
import { doWithProjectAssignmentsLock } from "./lock"
import { projectAssignmentResult } from "./results"
import type { ProjectAssignable } from "./utils"

interface ProjectResourceChange {
  previousResource?: ProjectAssignable
  savedResource: ProjectAssignable
  owner?: ProjectAssignable
}

// Screens and queries contribute dependencies to their owner. Only a change
// to the owner itself can add new project memberships.
export const propagateSavedResource = async ({
  owner,
  previousResource,
  savedResource,
}: ProjectResourceChange) => {
  const root = owner ?? savedResource
  return await projectAssignmentResult(
    sdk.projects.propagateProjectDependencyChanges({
      rootResourceId: root._id!,
      currentProjectIds: root.projectIds,
      previousProjectIds: (owner ?? previousResource)?.projectIds,
      previousResource,
      savedResource,
    })
  )
}

// Membership is stored on the resource itself. Keep its write and propagation
// together so a concurrent reassignment cannot invalidate the dependency graph.
export const saveWithProjectAssignments = async <
  T extends ProjectResourceChange,
>(
  save: () => Promise<T>
) =>
  doWithProjectAssignmentsLock(async () => {
    const change = await save()
    const projectAssignment = await propagateSavedResource(change)
    return { ...change, projectAssignment }
  })
