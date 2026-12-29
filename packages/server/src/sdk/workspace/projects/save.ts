import { context, HTTPError } from "@budibase/backend-core"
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
import { doWithProjectAssignmentsLock } from "./lock"
import { resolveProjectIds, resolveUpdatedProjectIds } from "./membership"
import {
  getValidProjectIdsForDuplication,
  type ProjectAssignable,
} from "./utils"

interface ResourceChange {
  previousResource?: ProjectAssignable
  savedResource: ProjectAssignable
  owner?: ProjectAssignable
}

// Screens and queries contribute dependencies to their owner without
// changing the owner's own membership.
const propagate = async ({
  owner,
  previousResource,
  savedResource,
}: ResourceChange) => {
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

// The resource document stores membership, so its write and propagation
// must see the same workspace state.
export const createResource = async <
  Input extends ProjectAssignable,
  Output extends ProjectAssignable,
>({
  resource,
  save,
}: {
  resource: Input
  save: (resource: Input) => Promise<Output>
}) =>
  doWithProjectAssignmentsLock(async () => {
    const projectIds = await resolveProjectIds(resource.projectIds)
    const savedResource = await save({ ...resource, projectIds })
    const projectAssignment = await propagate({ savedResource })
    return { savedResource, projectAssignment }
  })

export const updateResource = async <
  T extends ProjectAssignable,
  U extends ProjectAssignable,
>({
  projectIds,
  load,
  save,
}: {
  projectIds?: string[]
  load: () => Promise<T>
  save: (input: { previous: T; projectIds?: string[] }) => Promise<U>
}) =>
  doWithProjectAssignmentsLock(async () => {
    const previousResource = await load()
    const resolved = await resolveUpdatedProjectIds({
      projectIds,
      currentProjectIds: previousResource.projectIds,
    })
    const savedResource = await save({
      previous: previousResource,
      projectIds: resolved,
    })
    const projectAssignment = await propagate({
      previousResource,
      savedResource,
    })
    return { previousResource, savedResource, projectAssignment }
  })

export const createAutomation = async ({
  automation,
  sourceAutomationId,
  restoring,
  save,
}: {
  automation: Automation
  sourceAutomationId?: string
  restoring: boolean
  save: (resource: Automation) => Promise<Automation>
}) =>
  doWithProjectAssignmentsLock(async () => {
    const source =
      sourceAutomationId && !restoring
        ? await sdk.automations.get(sourceAutomationId)
        : undefined
    const projectIds = source
      ? await getValidProjectIdsForDuplication(source.projectIds)
      : await resolveProjectIds(automation.projectIds)
    const createdAutomation = await save({ ...automation, projectIds })
    // A history restore replays the saved snapshot, including its exclusions.
    const projectAssignment = restoring
      ? undefined
      : await propagate({
          previousResource: source,
          savedResource: createdAutomation,
        })
    return { createdAutomation, projectAssignment }
  })

export const saveScreen = async ({
  screen,
  afterSave,
}: {
  screen: Screen
  afterSave?: () => Promise<void>
}) =>
  doWithProjectAssignmentsLock(async () => {
    const owner = await sdk.workspaceApps.get(screen.workspaceAppId)
    if (!owner) {
      throw new HTTPError("Workspace app id not valid", 400)
    }
    const stored =
      screen._id && screen._rev
        ? await context.getWorkspaceDB().get<Screen>(screen._id)
        : undefined
    // Fetch repairs missing workspace app IDs on older screens.
    const previous =
      stored && !stored.workspaceAppId
        ? (await sdk.screens.fetch()).find(({ _id }) => _id === stored._id)
        : stored
    const savedScreen = screen._id
      ? await sdk.screens.update(screen)
      : await sdk.screens.create(screen)
    const projectAssignment = await propagate({
      owner,
      previousResource:
        previous?.workspaceAppId === owner._id ? previous : undefined,
      savedResource: savedScreen,
    })
    await afterSave?.()
    return { savedScreen, projectAssignment }
  })

interface QueryChange
  extends Omit<MovedQueryDependencyPropagationInput, "existingQuery"> {
  existingQuery?: Query
}

export const saveQuery = async <T extends QueryChange>(
  save: () => Promise<T>
) =>
  doWithProjectAssignmentsLock(async () => {
    const result = await save()
    const { query, existingQuery, datasource } = result
    const projectAssignment =
      existingQuery && existingQuery.datasourceId !== datasource._id
        ? await projectAssignmentResult(
            sdk.projects.propagateMovedQueryDependencies({
              ...result,
              existingQuery,
            })
          )
        : await propagate({
            owner: datasource,
            previousResource: existingQuery,
            savedResource: query,
          })
    return { ...result, projectAssignment }
  })

export const importQueries = async <T extends { queries: Query[] }>({
  datasourceId,
  createdDatasource,
  persist,
}: {
  datasourceId: string
  createdDatasource?: ProjectAssignmentResponse
  persist: () => Promise<T>
}) =>
  doWithProjectAssignmentsLock(async () => {
    const result = await persist()
    const datasource = await sdk.datasources.get(datasourceId)
    const assignment = await projectAssignmentResult(
      sdk.projects.propagateCreatedResourceDependencies({
        rootResourceId: datasourceId,
        projectIds: datasource.projectIds,
        savedResources: result.queries,
      })
    )
    return {
      ...result,
      projectAssignment: mergeProjectAssignmentResults([
        createdDatasource?.projectAssignment,
        assignment,
      ]),
    }
  })

export const createRowAction = async ({
  tableId,
  name,
}: {
  tableId: string
  name: string
}) =>
  doWithProjectAssignmentsLock(async () => {
    const table = await sdk.tables.getTable(tableId)
    if (!table) {
      throw new HTTPError("Not Found", 404)
    }
    const createdAction = await sdk.rowActions.create(table._id!, { name })
    const projectAssignment = await projectAssignmentResult(
      sdk.projects.propagateProjectIdsToDependencyIds({
        dependencyIds: [createdAction.automationId],
        projectIds: table.projectIds || [],
      })
    )
    return { tableId: table._id!, createdAction, projectAssignment }
  })

export const saveTable = async <T extends { savedTable: Table }>({
  table,
  save,
}: {
  table: Table
  save: () => Promise<T>
}) =>
  doWithProjectAssignmentsLock(async () => {
    let previousTable: Table | undefined
    if (!isExternalTable(table)) {
      if (table._id) {
        previousTable = await sdk.tables.getTable(table._id)
      }
      table.projectIds = await resolveUpdatedProjectIds({
        projectIds: table.projectIds,
        currentProjectIds: previousTable?.projectIds,
      })
    }
    const result = await save()
    const { savedTable } = result
    if (isExternalTable(savedTable)) {
      return { ...result, projectAssignment: undefined }
    }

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
      await propagate({
        previousResource: previousTable,
        savedResource: savedTable,
      })
    )
    if (addedIds.length) {
      const persisted = await sdk.tables.getTable(savedTable._id!)
      savedTable._rev = persisted._rev
      savedTable.projectIds = persisted.projectIds
    }
    return {
      ...result,
      projectAssignment: mergeProjectAssignmentResults(assignments),
    }
  })
