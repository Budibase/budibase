import type {
  Automation,
  Query,
  Screen,
  Table,
  ProjectAssignmentResponse,
} from "@budibase/types"
import { getLinkedTableIDs } from "../../../db/linkedRows/linkUtils"
import {
  breakExternalTableId,
  isExternalTable,
  isExternalTableID,
} from "../../../integrations/utils"
import {
  projectAssignmentResult,
  mergeProjectAssignmentResults,
} from "../../../utilities/projects"
import sdk from "../.."
import type { MovedQueryDependencyPropagationInput } from "./dependencies"
import { resolveProjectIds } from "./membership"
import {
  getValidProjectIdsForDuplication,
  type ProjectAssignable,
} from "./utils"

interface ResourceChange {
  previousResource?: ProjectAssignable
  savedResource: ProjectAssignable
  owner?: ProjectAssignable
  restoring?: boolean
}

// Screens and queries contribute dependencies to their owner without
// changing the owner's own membership.
export const propagateResourceChanges = async ({
  restoring,
  owner,
  previousResource,
  savedResource,
}: ResourceChange) => {
  // History restores replay the saved snapshot, including its exclusions.
  if (restoring) return undefined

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

export const resolveAutomationProjects = async ({
  automation,
  sourceAutomationId,
  restoring,
}: {
  automation: Automation
  sourceAutomationId?: string
  restoring: boolean
}) => {
  const source =
    sourceAutomationId && !restoring
      ? await sdk.automations.get(sourceAutomationId)
      : undefined
  const projectIds = source
    ? await getValidProjectIdsForDuplication(source.projectIds)
    : await resolveProjectIds(automation.projectIds)
  return { source, projectIds }
}

export const propagateScreenChanges = async ({
  previousScreen,
  savedScreen,
}: {
  previousScreen?: Screen
  savedScreen: Screen
}) => {
  const owner = await sdk.workspaceApps.get(savedScreen.workspaceAppId)
  if (!owner) return undefined
  return propagateResourceChanges({
    owner,
    previousResource:
      previousScreen?.workspaceAppId === owner._id ? previousScreen : undefined,
    savedResource: savedScreen,
  })
}

interface QueryChange
  extends Omit<MovedQueryDependencyPropagationInput, "existingQuery"> {
  existingQuery?: Query
}

export const propagateQueryChanges = async (result: QueryChange) => {
  const { query, existingQuery, datasource } = result
  return existingQuery && existingQuery.datasourceId !== datasource._id
    ? await projectAssignmentResult(
        sdk.projects.propagateMovedQueryDependencies({
          ...result,
          existingQuery,
        })
      )
    : await propagateResourceChanges({
        owner: await sdk.datasources.get(datasource._id!),
        previousResource: existingQuery,
        savedResource: query,
      })
}

export const propagateImportedQueries = async ({
  datasourceId,
  createdDatasource,
  queries,
}: {
  datasourceId: string
  createdDatasource?: ProjectAssignmentResponse
  queries: Query[]
}) => {
  const datasource = await sdk.datasources.get(datasourceId)
  const assignment = await projectAssignmentResult(
    sdk.projects.propagateCreatedResourceDependencies({
      rootResourceId: datasourceId,
      projectIds: datasource.projectIds,
      savedResources: queries,
    })
  )
  return mergeProjectAssignmentResults([
    createdDatasource?.projectAssignment,
    assignment,
  ])
}

export const assignRowActionAutomation = async ({
  tableId,
  automationId,
}: {
  tableId: string
  automationId: string
}) => {
  const owner = await sdk.tables.getTable(tableId)
  return projectAssignmentResult(
    sdk.projects.propagateProjectIdsToDependencyIds({
      dependencyIds: [automationId],
      projectIds: owner.projectIds || [],
    })
  )
}

export const propagateTableChanges = async ({
  previousTable,
  savedTable,
  eventPreviousTable,
}: {
  previousTable?: Table
  savedTable: Table
  eventPreviousTable?: Table
}) => {
  if (isExternalTable(savedTable)) return undefined

  const previousIds = new Set(
    previousTable ? getLinkedTableIDs(previousTable.schema) : []
  )
  const addedIds = Array.from(
    new Set(getLinkedTableIDs(savedTable.schema))
  ).filter(id => id !== savedTable._id && !previousIds.has(id))
  const existingProjectIds = new Set(savedTable.projectIds)
  const assignments = []
  // A new link also makes this table a dependency of the other side.
  for (const linked of await sdk.tables.getTables(addedIds)) {
    const owner = isExternalTableID(linked._id!)
      ? await sdk.datasources.get(
          breakExternalTableId(linked._id!).datasourceId
        )
      : linked
    assignments.push(
      await projectAssignmentResult(
        sdk.projects.propagateProjectIdsToDependencySubtrees({
          blockedResourceIds: [owner._id!],
          dependencyIds: [savedTable._id!],
          projectIds: (owner.projectIds || []).filter(
            id => !existingProjectIds.has(id)
          ),
        })
      )
    )
  }
  assignments.push(
    await propagateResourceChanges({
      previousResource: eventPreviousTable ?? previousTable,
      savedResource: savedTable,
    })
  )
  if (addedIds.length) {
    const persisted = await sdk.tables.getTable(savedTable._id!)
    savedTable._rev = persisted._rev
    savedTable.projectIds = persisted.projectIds
  }
  return mergeProjectAssignmentResults(assignments)
}
