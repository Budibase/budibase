import { context, HTTPError } from "@budibase/backend-core"
import type {
  AnyDocument,
  WithDocMetadata,
  UpdateProjectAssignmentRequest,
} from "@budibase/types"
import { resolveProjectIds } from "./membership"
import {
  getResourceType,
  isAllowedProjectAssignmentResourceId,
} from "../resources/utils"
import {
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
  return {
    resourceId,
    resourceRev: response.rev,
    projectIds: uniqueProjectIds ?? [],
  }
}
