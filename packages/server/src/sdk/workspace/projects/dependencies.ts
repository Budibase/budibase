import { createHash } from "crypto"
import { context } from "@budibase/backend-core"
import {
  type Agent,
  type AnyDocument,
  type Datasource,
  type Query,
  type PreviewProjectAssignmentResponse,
  type ProjectAssignmentDependency,
  ResourceType,
} from "@budibase/types"
import isEqual from "lodash/isEqual"
import sdk from "../.."
import { projectAssignmentResult } from "../../../utilities/projects"
import { doWithProjectAssignmentsLock } from "./lock"
import {
  collectTransitiveResourceDependencies,
  type ResourceDependencyAnalysis,
  type ResourceDependencyGraph,
} from "../resources"
import {
  compareResourceIds,
  getResourceType,
  isAllowedProjectAssignmentResourceId,
} from "../resources/utils"
import {
  getProjectIds,
  isProjectAssignableResourceType,
  unionProjectIds,
  withProjectIds,
  type ProjectAssignable,
} from "./utils"

const MAX_PROPAGATION_RETRIES = 3

export type ProjectPropagationOutcome = (
  | { status: "complete" }
  | { status: "incomplete"; resourceIds: string[] }
) & { assignedResourceIds?: string[] }

interface ProjectDependencyPreviewInput {
  resourceId: string
  resourceRev: string
  resourceProjectIds: string[]
  projectIds: string[]
}

export interface SelectiveProjectPropagationInput {
  dependencyIds: string[]
  projectIds: string[]
}

export interface ProjectDependencyChangeInput {
  rootResourceId: string
  currentProjectIds?: string[]
  previousProjectIds?: string[]
  previousResource?: AnyDocument
  savedResource: AnyDocument
}

export interface ProjectDependencySubtreePropagationInput {
  blockedResourceIds?: string[]
  dependencyIds: string[]
  projectIds?: string[]
}

export interface CreatedResourceDependencyPropagationInput {
  rootResourceId: string
  projectIds?: string[]
  savedResources: AnyDocument[]
}

const incompletePropagation = ({
  resourceIds,
  error,
  assignedResourceIds = [],
}: {
  resourceIds: Iterable<string>
  error: unknown
  assignedResourceIds?: Iterable<string>
}): ProjectPropagationOutcome => {
  const failedResourceIds = Array.from(new Set(resourceIds)).sort()
  console.log(
    "Failed to update some project dependency assignments.",
    failedResourceIds,
    error
  )
  return {
    status: "incomplete",
    resourceIds: failedResourceIds,
    assignedResourceIds: Array.from(assignedResourceIds),
  }
}

const isAssignableDependency = (dependency: {
  id: string
  type: ResourceType
}) =>
  isProjectAssignableResourceType(dependency.type) &&
  isAllowedProjectAssignmentResourceId(dependency.id)

const createProjectAssignmentPreview = ({
  dependencies,
  projectIds,
  resourceRev,
  resourceProjectIds,
}: {
  dependencies: ProjectAssignmentDependency[]
  projectIds: string[]
  resourceRev: string
  resourceProjectIds: string[]
}): PreviewProjectAssignmentResponse => ({
  resourceRev,
  resourceProjectIds,
  dependencies,
  dependencyFingerprint: createHash("sha256")
    .update(
      JSON.stringify({
        projectIds: Array.from(new Set(projectIds)).sort(compareResourceIds),
        dependencies: dependencies
          .map(dependency => ({
            id: dependency.id,
            projectIdsToAdd: Array.from(
              new Set(dependency.projectIdsToAdd)
            ).sort(compareResourceIds),
          }))
          .sort((a, b) => compareResourceIds(a.id, b.id)),
      })
    )
    .digest("base64url"),
})

export const getProjectAssignmentPreview = async ({
  resourceId,
  resourceRev,
  resourceProjectIds,
  projectIds,
}: ProjectDependencyPreviewInput): Promise<PreviewProjectAssignmentResponse> => {
  if (!projectIds.length) {
    return createProjectAssignmentPreview({
      dependencies: [],
      projectIds,
      resourceRev,
      resourceProjectIds,
    })
  }

  const assignableDependencies =
    await getProjectAssignableDependencies(resourceId)
  const dependenciesById = new Map(
    assignableDependencies.map(dependency => [dependency.id, dependency])
  )
  if (!dependenciesById.size) {
    return createProjectAssignmentPreview({
      dependencies: [],
      projectIds,
      resourceRev,
      resourceProjectIds,
    })
  }

  const db = context.getWorkspaceDB()
  const docs = await db.getMultiple<AnyDocument & ProjectAssignable>(
    Array.from(dependenciesById.keys()),
    { allowMissing: true }
  )

  const dependencies = docs.flatMap(doc => {
    const dependency = dependenciesById.get(doc._id!)
    if (!dependency) {
      return []
    }
    const existingProjectIds = new Set(getProjectIds(doc))
    const projectIdsToAdd = projectIds.filter(
      projectId => !existingProjectIds.has(projectId)
    )
    return projectIdsToAdd.length ? [{ ...dependency, projectIdsToAdd }] : []
  })
  return createProjectAssignmentPreview({
    dependencies,
    projectIds,
    resourceRev,
    resourceProjectIds,
  })
}

const getProjectAssignableDependencies = async (resourceId: string) => {
  const { graph } = await sdk.resources.analyseResourceDependencies({
    includeProjects: false,
    includeDatasourceQueries: true,
  })
  return collectTransitiveResourceDependencies(graph, resourceId)
    .filter(isAssignableDependency)
    .sort(
      (a, b) =>
        compareResourceIds(a.type, b.type) ||
        compareResourceIds(a.name, b.name) ||
        compareResourceIds(a.id, b.id)
    )
}

const withoutRevisionMetadata = (resource: AnyDocument) => {
  const { _rev: _revision, updatedAt: _updatedAt, ...comparable } = resource
  return comparable
}

const collectAssignableDependencyIds = ({
  blockedResourceIds = [],
  graph,
  includeRoots = false,
  resourceIds,
}: {
  blockedResourceIds?: string[]
  graph: ResourceDependencyGraph
  includeRoots?: boolean
  resourceIds: string[]
}) => {
  const blocked = new Set(blockedResourceIds)
  const ids = new Set<string>()
  for (const resourceId of resourceIds) {
    if (includeRoots && !blocked.has(resourceId)) {
      const type = getResourceType(resourceId)
      if (type && isAssignableDependency({ id: resourceId, type })) {
        ids.add(resourceId)
      }
    }
    const dependencies = collectTransitiveResourceDependencies(
      graph,
      resourceId,
      new Set(blocked)
    )
    for (const dependency of dependencies) {
      if (isAssignableDependency(dependency)) {
        ids.add(dependency.id)
      }
    }
  }
  return Array.from(ids).sort(compareResourceIds)
}

const getNewDependencyIds = ({
  analysis,
  rootResourceId,
  previousResource,
  savedResource,
}: {
  analysis: ResourceDependencyAnalysis
  rootResourceId: string
  previousResource?: AnyDocument
  savedResource: AnyDocument
}) => {
  const { graph, findReferencedResources } = analysis
  const blockedResourceIds = [rootResourceId]
  if (savedResource._id) {
    blockedResourceIds.push(savedResource._id)
  }
  const previousDependencyIds = collectAssignableDependencyIds({
    graph,
    blockedResourceIds,
    includeRoots: true,
    resourceIds: previousResource
      ? findReferencedResources(previousResource).map(resource => resource.id)
      : [],
  })

  // A new path to an existing dependency must preserve its prior exclusion.
  return collectAssignableDependencyIds({
    graph,
    blockedResourceIds: [...blockedResourceIds, ...previousDependencyIds],
    includeRoots: true,
    resourceIds: findReferencedResources(savedResource).map(
      resource => resource.id
    ),
  })
}

const mergePropagationOutcomes = (
  outcomes: ProjectPropagationOutcome[]
): ProjectPropagationOutcome => {
  const failedResourceIds = outcomes.flatMap(outcome =>
    outcome.status === "incomplete" ? outcome.resourceIds : []
  )
  const assignedResourceIds = Array.from(
    new Set(outcomes.flatMap(outcome => outcome.assignedResourceIds || []))
  ).filter(id => !failedResourceIds.includes(id))
  return failedResourceIds.length
    ? {
        status: "incomplete",
        resourceIds: Array.from(new Set(failedResourceIds)),
        assignedResourceIds,
      }
    : { status: "complete", assignedResourceIds }
}

export const propagateProjectIdsToDependencyIds = async ({
  dependencyIds,
  projectIds,
}: SelectiveProjectPropagationInput): Promise<ProjectPropagationOutcome> => {
  const uniqueDependencyIds = Array.from(new Set(dependencyIds)).sort()
  if (!uniqueDependencyIds.length || !projectIds.length) {
    return { status: "complete" }
  }

  let idsToUpdate = uniqueDependencyIds
  const failedIds = new Set<string>()
  const assignedIds = new Set<string>()

  try {
    const db = context.getWorkspaceDB()
    for (
      let attempt = 0;
      attempt < MAX_PROPAGATION_RETRIES && idsToUpdate.length;
      attempt++
    ) {
      const docs = await db.getMultiple<AnyDocument & ProjectAssignable>(
        idsToUpdate,
        { allowMissing: true }
      )
      const fetchedIds = new Set(docs.map(doc => doc._id))
      idsToUpdate
        .filter(id => !fetchedIds.has(id))
        .forEach(id => failedIds.add(id))

      const updates = docs.flatMap(doc => {
        const existing = getProjectIds(doc)
        const next = unionProjectIds(existing, projectIds)
        if ((next?.length || 0) !== existing.length) {
          return [withProjectIds(doc, next)]
        }
        assignedIds.add(doc._id!)
        return []
      })

      if (!updates.length) {
        idsToUpdate = []
        break
      }

      const results = await db.bulkDocs(updates)
      results.forEach((result, index) => {
        if (!result.error) assignedIds.add(updates[index]._id!)
      })
      const failures = results
        .map((result, index) => ({ result, doc: updates[index] }))
        .filter(({ result }) => result.error)

      for (const { result, doc } of failures) {
        if (result.error !== "conflict") {
          failedIds.add(doc._id)
        }
      }

      idsToUpdate = failures
        .filter(({ result }) => result.error === "conflict")
        .map(({ doc }) => doc._id)
    }
  } catch (error) {
    return incompletePropagation({
      resourceIds: [...failedIds, ...idsToUpdate].filter(
        id => !assignedIds.has(id)
      ),
      assignedResourceIds: assignedIds,
      error,
    })
  }

  idsToUpdate.forEach(id => failedIds.add(id))
  if (failedIds.size) {
    return incompletePropagation({
      resourceIds: failedIds,
      assignedResourceIds: assignedIds,
      error: new Error("Project dependency assignment did not complete."),
    })
  }

  return { status: "complete", assignedResourceIds: Array.from(assignedIds) }
}

export const propagateProjectIdsToDependencySubtrees = async ({
  blockedResourceIds,
  dependencyIds,
  projectIds = [],
}: ProjectDependencySubtreePropagationInput): Promise<ProjectPropagationOutcome> => {
  if (!dependencyIds.length || !projectIds.length) {
    return { status: "complete" }
  }

  try {
    const { graph } = await sdk.resources.analyseResourceDependencies({
      includeProjects: false,
      includeDatasourceQueries: true,
    })
    return await propagateProjectIdsToDependencyIds({
      dependencyIds: collectAssignableDependencyIds({
        blockedResourceIds,
        graph,
        includeRoots: true,
        resourceIds: dependencyIds,
      }),
      projectIds,
    })
  } catch (error) {
    return incompletePropagation({ resourceIds: dependencyIds, error })
  }
}

export const propagateCreatedResourceDependencies = async ({
  rootResourceId,
  projectIds = [],
  savedResources,
}: CreatedResourceDependencyPropagationInput): Promise<ProjectPropagationOutcome> => {
  if (!savedResources.length || !projectIds.length) {
    return { status: "complete" }
  }

  try {
    const analysis = await sdk.resources.analyseResourceDependencies({
      includeProjects: false,
      includeDatasourceQueries: true,
    })
    const dependencyIds = savedResources.flatMap(savedResource =>
      getNewDependencyIds({
        analysis,
        rootResourceId,
        savedResource,
      })
    )
    return await propagateProjectIdsToDependencyIds({
      dependencyIds,
      projectIds,
    })
  } catch (error) {
    return incompletePropagation({ resourceIds: [rootResourceId], error })
  }
}

const propagateNewResourceDependencies = async ({
  analysis,
  rootResourceId,
  previousResource,
  savedResource,
  projectIds,
}: {
  analysis: ResourceDependencyAnalysis
  rootResourceId: string
  previousResource?: AnyDocument
  savedResource: AnyDocument
  projectIds: string[]
}): Promise<ProjectPropagationOutcome> => {
  if (!projectIds.length) {
    return { status: "complete" }
  }
  const dependencyIds = getNewDependencyIds({
    analysis,
    rootResourceId,
    previousResource,
    savedResource,
  })
  return await propagateProjectIdsToDependencyIds({
    dependencyIds,
    projectIds,
  })
}

export const propagateProjectDependencyChanges = async ({
  rootResourceId,
  currentProjectIds = [],
  previousProjectIds = [],
  previousResource,
  savedResource,
}: ProjectDependencyChangeInput): Promise<ProjectPropagationOutcome> => {
  if (!currentProjectIds.length) {
    return { status: "complete" }
  }

  const previousProjects = new Set(previousProjectIds)
  const addedProjectIds = currentProjectIds.filter(
    projectId => !previousProjects.has(projectId)
  )
  const existingProjectIds = currentProjectIds.filter(projectId =>
    previousProjects.has(projectId)
  )
  const resourceContentChanged =
    !previousResource ||
    !isEqual(
      withoutRevisionMetadata(previousResource),
      withoutRevisionMetadata(savedResource)
    )

  if (!addedProjectIds.length && !resourceContentChanged) {
    return { status: "complete" }
  }

  let analysis: ResourceDependencyAnalysis
  try {
    analysis = await sdk.resources.analyseResourceDependencies({
      includeProjects: false,
      includeDatasourceQueries: true,
    })
  } catch (error) {
    return incompletePropagation({ resourceIds: [rootResourceId], error })
  }
  const { graph } = analysis

  const outcomes: ProjectPropagationOutcome[] = []

  if (addedProjectIds.length) {
    outcomes.push(
      await propagateProjectIdsToDependencyIds({
        dependencyIds: collectAssignableDependencyIds({
          graph,
          resourceIds: [rootResourceId],
        }),
        projectIds: addedProjectIds,
      })
    )
  }

  if (existingProjectIds.length && resourceContentChanged) {
    outcomes.push(
      await propagateNewResourceDependencies({
        analysis,
        rootResourceId,
        previousResource,
        savedResource,
        projectIds: existingProjectIds,
      })
    )
  }

  return mergePropagationOutcomes(outcomes)
}

export interface MovedQueryDependencyPropagationInput {
  existingDatasource: Datasource
  datasource: Datasource
  existingQuery: Query
  query: Query
  referencingAgents: Agent[]
}

export const propagateMovedQueryDependencies = async ({
  existingDatasource,
  datasource,
  existingQuery,
  query,
  referencingAgents,
}: MovedQueryDependencyPropagationInput): Promise<ProjectPropagationOutcome> => {
  const outcomes: ProjectPropagationOutcome[] = []
  const sourceProjectIds = new Set(existingDatasource.projectIds || [])
  const destinationProjectIds = new Set(datasource.projectIds || [])
  const sharedProjectIds = Array.from(destinationProjectIds).filter(projectId =>
    sourceProjectIds.has(projectId)
  )
  const destinationOnlyProjectIds = Array.from(destinationProjectIds).filter(
    projectId => !sourceProjectIds.has(projectId)
  )

  const newAgentProjectIds = Array.from(
    new Set(referencingAgents.flatMap(agent => agent.projectIds || []))
  ).filter(
    projectId =>
      sourceProjectIds.has(projectId) && !destinationProjectIds.has(projectId)
  )
  if (!destinationProjectIds.size && !newAgentProjectIds.length) {
    return { status: "complete" }
  }
  let analysis: ResourceDependencyAnalysis
  try {
    analysis = await sdk.resources.analyseResourceDependencies({
      includeProjects: false,
      includeDatasourceQueries: true,
    })
  } catch (error) {
    return incompletePropagation({ resourceIds: [datasource._id!], error })
  }

  outcomes.push(
    await propagateNewResourceDependencies({
      analysis,
      rootResourceId: datasource._id!,
      projectIds: sharedProjectIds,
      previousResource: existingQuery,
      savedResource: query,
    })
  )
  outcomes.push(
    await propagateNewResourceDependencies({
      analysis,
      rootResourceId: datasource._id!,
      projectIds: destinationOnlyProjectIds,
      savedResource: query,
    })
  )

  outcomes.push(
    await propagateNewResourceDependencies({
      analysis,
      rootResourceId: datasource._id!,
      projectIds: newAgentProjectIds,
      previousResource: existingQuery,
      savedResource: query,
    })
  )

  if (newAgentProjectIds.length) {
    outcomes.push(
      await propagateProjectIdsToDependencyIds({
        dependencyIds: collectAssignableDependencyIds({
          blockedResourceIds: [query._id!],
          graph: analysis.graph,
          includeRoots: true,
          resourceIds: [datasource._id!],
        }),
        projectIds: newAgentProjectIds,
      })
    )
  }
  return mergePropagationOutcomes(outcomes)
}

interface ProjectResourceChange {
  previousResource?: ProjectAssignable
  savedResource: ProjectAssignable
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
    const { previousResource, savedResource } = change
    const projectAssignment = await projectAssignmentResult(
      propagateProjectDependencyChanges({
        rootResourceId: savedResource._id!,
        currentProjectIds: savedResource.projectIds,
        previousProjectIds: previousResource?.projectIds ?? [],
        previousResource,
        savedResource,
      })
    )
    return { ...change, projectAssignment }
  })
