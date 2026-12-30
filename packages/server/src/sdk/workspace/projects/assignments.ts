import { context, HTTPError } from "@budibase/backend-core"
import type {
  AnyDocument,
  WithDocMetadata,
  PreviewProjectAssignmentRequest,
  UpdateProjectAssignmentRequest,
} from "@budibase/types"
import { resolveProjectIds } from "./membership"
import {
  getProjectAssignmentPreview,
  propagateProjectIdsToDependencyIds,
} from "./dependencies"
import {
  getResourceType,
  isAllowedProjectAssignmentResourceId,
} from "../resources/utils"
import {
  isProjectAssignableResourceType,
  type ProjectAssignable,
  withProjectIds,
} from "./utils"

interface UpdateResourceProjectAssignmentInput {
  resourceId: string
  resourceRev: string
  projectIds: string[]
}

export const getProjectAssignableResource = async (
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

export const updateResourceProjectAssignment = async ({
  resourceId,
  resourceRev,
  projectIds,
}: UpdateResourceProjectAssignmentInput): Promise<
  WithDocMetadata<AnyDocument & ProjectAssignable>
> => {
  const db = context.getWorkspaceDB()
  const uniqueProjectIds = await resolveProjectIds(projectIds)
  const resource = await getProjectAssignableResource(resourceId)
  if (resource._rev !== resourceRev) {
    throw new HTTPError("Resource revision does not match.", 409)
  }

  const updated = withProjectIds(resource, uniqueProjectIds)
  const response = await db.put(updated)
  return {
    ...updated,
    _rev: response.rev,
  }
}

export const previewAssignment = async ({
  resourceId,
  projectIds: requestedProjectIds,
}: PreviewProjectAssignmentRequest) => {
  const projectIds = (await resolveProjectIds(requestedProjectIds)) || []
  const resource = await getProjectAssignableResource(resourceId)
  return getProjectAssignmentPreview({
    resourceId,
    resourceRev: resource._rev,
    resourceProjectIds: resource.projectIds || [],
    projectIds,
  })
}

export const updateAssignment = async ({
  resourceId,
  projectIds: requestedProjectIds,
  dependencyFingerprint,
  resourceRev,
  dependencyIds,
}: UpdateProjectAssignmentRequest & { resourceId: string }) => {
  let selectedDependencyIds: string[] = []
  if (dependencyIds.length) {
    if (!requestedProjectIds.length) {
      throw new HTTPError(
        "Dependencies cannot be assigned without a project.",
        400
      )
    }

    const preview = await previewAssignment({
      resourceId,
      projectIds: requestedProjectIds,
    })
    if (preview.dependencyFingerprint !== dependencyFingerprint) {
      throw new HTTPError(
        "Resource dependencies changed. Preview the project assignment again.",
        409
      )
    }
    const { dependencies } = preview
    const dependencyIdsSet = new Set(dependencyIds)
    const validDependencyIds = new Set(
      dependencies.map(dependency => dependency.id)
    )
    const invalidDependencyId = dependencyIds.find(
      dependencyId => !validDependencyIds.has(dependencyId)
    )
    if (invalidDependencyId) {
      throw new HTTPError(
        `Resource '${invalidDependencyId}' is not an assignable dependency.`,
        400
      )
    }

    selectedDependencyIds = dependencies
      .map(dependency => dependency.id)
      .filter(dependencyId => dependencyIdsSet.has(dependencyId))
  }

  const updatedResource = await updateResourceProjectAssignment({
    resourceId,
    resourceRev,
    projectIds: requestedProjectIds,
  })
  const projectIds = updatedResource.projectIds ?? []
  const outcome = await propagateProjectIdsToDependencyIds({
    dependencyIds: selectedDependencyIds,
    projectIds,
  })
  const failedIds = new Set(
    outcome.status === "incomplete" ? outcome.resourceIds : []
  )

  return {
    resourceId,
    resourceRev: updatedResource._rev,
    projectIds,
    failedDependencyIds: Array.from(failedIds),
    assignedDependencyIds: selectedDependencyIds.filter(
      dependencyId => !failedIds.has(dependencyId)
    ),
  }
}
