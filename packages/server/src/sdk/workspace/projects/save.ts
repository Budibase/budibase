import { context, HTTPError } from "@budibase/backend-core"
import type {
  Automation,
  Query,
  Screen,
  Table,
  TableRequest,
  ProjectAssignmentResponse,
} from "@budibase/types"
import isEqual from "lodash/isEqual"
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
  lockHeld?: boolean
  owner?: ProjectAssignable
}

// Screens and queries contribute dependencies to their owner without
// changing the owner's own membership.
const propagate = async ({
  owner,
  lockHeld = false,
  previousResource,
  savedResource,
}: ResourceChange) => {
  const root = owner ?? savedResource
  return await projectAssignmentResult(
    sdk.projects.propagateProjectDependencyChanges({
      lockHeld,
      rootResourceId: root._id!,
      currentProjectIds: root.projectIds,
      previousProjectIds: (owner ?? previousResource)?.projectIds,
      previousResource,
      savedResource,
    })
  )
}

// An unchanged membership is protected by the document revision. Only a
// membership change needs to coordinate validation and persistence with deletion.
const changesMembership = ({
  projectIds,
  previous,
}: {
  projectIds?: string[]
  previous?: ProjectAssignable
}) =>
  projectIds !== undefined && !isEqual(projectIds, previous?.projectIds ?? [])

const withAssignmentLockIf = <T>({
  required,
  task,
}: {
  required: boolean
  task: (lockHeld: boolean) => Promise<T>
}) => (required ? doWithProjectAssignmentsLock(() => task(true)) : task(false))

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
  withAssignmentLockIf({
    required: !!resource.projectIds?.length,
    task: async lockHeld => {
      const projectIds = await resolveProjectIds(resource.projectIds)
      const savedResource = await save({ ...resource, projectIds })
      const projectAssignment = await propagate({ savedResource, lockHeld })
      return { savedResource, projectAssignment }
    },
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
}) => {
  const previous = await load()
  return withAssignmentLockIf({
    required: changesMembership({ projectIds, previous }),
    task: async lockHeld => {
      const previousResource = lockHeld ? await load() : previous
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
        lockHeld,
      })
      return { previousResource, savedResource, projectAssignment }
    },
  })
}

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
  withAssignmentLockIf({
    required: !!sourceAutomationId || !!automation.projectIds?.length,
    task: async lockHeld => {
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
            lockHeld,
            previousResource: source,
            savedResource: createdAutomation,
          })
      return { createdAutomation, projectAssignment }
    },
  })

export const saveScreen = async ({
  screen,
  afterSave,
}: {
  screen: Screen
  afterSave?: () => Promise<void>
}) => {
  if (!(await sdk.workspaceApps.get(screen.workspaceAppId))) {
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
  const owner = await sdk.workspaceApps.get(screen.workspaceAppId)
  const projectAssignment =
    owner &&
    (await propagate({
      owner,
      previousResource:
        previous?.workspaceAppId === owner._id ? previous : undefined,
      savedResource: savedScreen,
    }))
  await afterSave?.()
  return { savedScreen, projectAssignment }
}

interface QueryChange
  extends Omit<MovedQueryDependencyPropagationInput, "existingQuery"> {
  existingQuery?: Query
}

export const saveQuery = async <T extends QueryChange>({
  query,
  save,
}: {
  query: Query
  save: (previous?: Query) => Promise<T>
}) => {
  const previous =
    query._id || query._rev
      ? await context.getWorkspaceDB().get<Query>(query._id!)
      : undefined
  return withAssignmentLockIf({
    required: !!previous && previous.datasourceId !== query.datasourceId,
    task: async lockHeld => {
      const result = await save(previous)
      const { query, existingQuery, datasource } = result
      const projectAssignment =
        lockHeld && existingQuery
          ? await projectAssignmentResult(
              sdk.projects.propagateMovedQueryDependencies({
                ...result,
                existingQuery,
              })
            )
          : await propagate({
              owner: await sdk.datasources.get(datasource._id!),
              previousResource: existingQuery,
              savedResource: query,
            })
      return { ...result, projectAssignment }
    },
  })
}

export const importQueries = async <T extends { queries: Query[] }>({
  datasourceId,
  createdDatasource,
  persist,
}: {
  datasourceId: string
  createdDatasource?: ProjectAssignmentResponse
  persist: () => Promise<T>
}) => {
  const result = await persist()
  const datasource = await sdk.datasources.get(datasourceId)
  const assignment = await withAssignmentLockIf({
    required: !!datasource.projectIds?.length && !!result.queries.length,
    task: async lockHeld => {
      const owner = lockHeld
        ? await sdk.datasources.get(datasourceId)
        : datasource
      return projectAssignmentResult(
        sdk.projects.propagateCreatedResourceDependencies({
          rootResourceId: datasourceId,
          projectIds: owner.projectIds,
          savedResources: result.queries,
        })
      )
    },
  })
  return {
    ...result,
    projectAssignment: mergeProjectAssignmentResults([
      createdDatasource?.projectAssignment,
      assignment,
    ]),
  }
}

export const createRowAction = async ({
  tableId,
  name,
}: {
  tableId: string
  name: string
}) => {
  const table = await sdk.tables.getTable(tableId)
  if (!table) {
    throw new HTTPError("Not Found", 404)
  }
  const createdAction = await sdk.rowActions.create(table._id!, { name })
  const current = await sdk.tables.getTable(tableId)
  const projectAssignment = current.projectIds?.length
    ? await doWithProjectAssignmentsLock(async () => {
        const owner = await sdk.tables.getTable(tableId)
        return projectAssignmentResult(
          sdk.projects.propagateProjectIdsToDependencyIds({
            dependencyIds: [createdAction.automationId],
            projectIds: owner.projectIds || [],
          })
        )
      })
    : undefined
  return { tableId: table._id!, createdAction, projectAssignment }
}

export const saveTable = async <
  T extends { savedTable: Table; eventPreviousTable?: Table },
>({
  table,
  save,
}: {
  table: TableRequest
  save: () => Promise<T>
}) => {
  if (isExternalTable(table)) {
    return { ...(await save()), projectAssignment: undefined }
  }
  const previous = table._id ? await sdk.tables.getTable(table._id) : undefined
  const existingLinks = new Set(
    previous ? getLinkedTableIDs(previous.schema) : []
  )
  const addsLink = getLinkedTableIDs(table.schema || {}).some(
    id => !existingLinks.has(id)
  )
  // Row imports reconcile under this same lock after a column rename or deletion.
  const rewritesRows =
    !!table._rename ||
    Object.keys(previous?.schema ?? {}).some(
      name => table.schema?.[name] == null
    )
  return withAssignmentLockIf({
    required:
      rewritesRows ||
      addsLink ||
      changesMembership({ projectIds: table.projectIds, previous }),
    task: async lockHeld => {
      const previousTable =
        lockHeld && table._id ? await sdk.tables.getTable(table._id) : previous
      if (previousTable) {
        table._rev = previousTable._rev
      }
      table.projectIds = await resolveUpdatedProjectIds({
        projectIds: table.projectIds,
        currentProjectIds: previousTable?.projectIds,
      })
      const result = await save()
      const { savedTable } = result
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
          lockHeld,
          previousResource: result.eventPreviousTable ?? previousTable,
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
    },
  })
}
