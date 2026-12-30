import { context, HTTPError } from "@budibase/backend-core"
import type {
  AnyDocument,
  Project,
  WithDocMetadata,
  UpdateProjectAssignmentRequest,
} from "@budibase/types"
import { resolveProjectIds } from "./membership"
import {
  getResourceType,
  isAllowedProjectAssignmentResourceId,
} from "../resources/utils"
import {
  getProjectIds,
  isProjectAssignableResourceType,
  type ProjectAssignable,
  withProjectIds,
} from "./utils"

const getProjectAssignableResource = async (
  resourceId: string
): Promise<WithDocMetadata<AnyDocument & ProjectAssignable>> => {
  const resourceType = getResourceType(resourceId)
  if (
    !resourceType ||
    !isProjectAssignableResourceType(resourceType) ||
    !isAllowedProjectAssignmentResourceId(resourceId)
  ) {
    throw new HTTPError("Resource cannot be assigned to a project.", 400)
  }

  const resource = await context
    .getWorkspaceDB()
    .tryGet<WithDocMetadata<AnyDocument & ProjectAssignable>>(resourceId)
  if (!resource) {
    throw new HTTPError(`Resource '${resourceId}' not found.`, 404)
  }
  return resource
}

export const updateAssignment = async ({
  resourceId,
  resourceRev,
  projectIds,
}: UpdateProjectAssignmentRequest & { resourceId: string }) => {
  const db = context.getWorkspaceDB()
  const uniqueProjectIds = await resolveProjectIds(projectIds)
  const resource = await getProjectAssignableResource(resourceId)
  if (resource._rev !== resourceRev) {
    throw new HTTPError("Resource revision does not match.", 409)
  }

  const updated = withProjectIds(resource, uniqueProjectIds)
  const response = await db.put(updated)
  // A deletion can finish after validation but before the resource write.
  if (uniqueProjectIds) {
    const previous = getProjectIds(resource)
    const projects = await db.getMultiple<Project>(
      [...previous, ...uniqueProjectIds],
      {
        allowMissing: true,
      }
    )
    const existing = new Set(projects.map(project => project._id))
    if (uniqueProjectIds.some(id => !existing.has(id))) {
      const restore = withProjectIds(
        resource,
        previous.filter(id => existing.has(id))
      )
      await db.put({ ...restore, _rev: response.rev })
      throw new HTTPError("Project deleted while assigning resource.", 409)
    }
  }
  return {
    resourceId,
    resourceRev: response.rev,
    projectIds: uniqueProjectIds ?? [],
  }
}
