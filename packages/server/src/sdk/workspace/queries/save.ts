import { context, events, HTTPError } from "@budibase/backend-core"
import { ValidQueryNameRegex } from "@budibase/shared-core"
import {
  DocumentType,
  type Query,
  type Agent,
  type CreateDatasourceResponse,
} from "@budibase/types"
import { generateQueryID } from "../../../db/utils"
import { assertDocumentIdType } from "../../../utilities/documentId"
import {
  projectAssignmentResult,
  mergeProjectAssignmentResults,
  withoutProjectAssignmentResult,
} from "../projects/results"
import sdk from "../.."

export const fromRequest = (input: Query) =>
  withoutProjectAssignmentResult(input)

export const save = async (input: Query) => {
  const query: Query = fromRequest(input)
  delete query.projectIds

  if (query._id) {
    assertDocumentIdType(query._id, DocumentType.QUERY)
  }

  // Validate query name
  if (!query?.name.match(ValidQueryNameRegex)) {
    throw new HTTPError("Invalid query name", 400)
  }

  const { eventFn, projectAssignment } =
    await sdk.projects.doWithProjectAssignmentsLock(() => saveQuery(query))
  await eventFn()
  return { query, projectAssignment }
}

const saveQuery = async (query: Query) => {
  const db = context.getWorkspaceDB()
  const datasource = await sdk.datasources.get(query.datasourceId)

  let eventFn
  let existingQuery: Query | undefined
  let existingDatasource = datasource
  if (!query._id && !query._rev) {
    query._id = generateQueryID(query.datasourceId)
    // flag to state whether the default bindings are empty strings (old behaviour) or null
    query.nullDefaultSupport = true
    eventFn = () => events.query.created(datasource, query)
  } else {
    // check if flag has previously been set, don't let it change
    // allow it to be explicitly set to false via API incase this is ever needed
    const persistedQuery = await db.get<Query>(query._id)
    if (persistedQuery._rev !== query._rev) {
      throw new HTTPError("Query revision does not match.", 409)
    }
    existingQuery = persistedQuery
    if (persistedQuery.datasourceId !== datasource._id) {
      existingDatasource = await sdk.datasources.get(
        persistedQuery.datasourceId
      )
    }
    if (persistedQuery.nullDefaultSupport && query.nullDefaultSupport == null) {
      query.nullDefaultSupport = true
    }
    eventFn = () => events.query.updated(datasource, query)
  }
  if (existingDatasource.source !== datasource.source) {
    throw new HTTPError(
      "Cannot change the integration type of an existing query",
      400
    )
  }
  const datasourceChanged =
    existingQuery?.datasourceId !== undefined &&
    existingQuery.datasourceId !== datasource._id
  let referencingAgents: Agent[] = []
  if (
    existingQuery &&
    (datasourceChanged || existingQuery.name !== query.name)
  ) {
    referencingAgents = await sdk.ai.agents.migrateQueryToolReferences({
      existingDatasource,
      updatedDatasource: datasource,
      existingQuery,
      updatedQuery: query,
    })
  }
  const response = await db.put(query)
  query._rev = response.rev

  let projectAssignment
  if (!existingQuery || existingQuery.datasourceId === datasource._id) {
    projectAssignment = await sdk.projects.propagateSavedResource({
      owner: datasource,
      previousResource: existingQuery,
      savedResource: query,
    })
  } else {
    projectAssignment = await projectAssignmentResult(
      sdk.projects.propagateMovedQueryDependencies({
        existingDatasource,
        datasource,
        existingQuery,
        query,
        referencingAgents,
      })
    )
  }
  return { eventFn, projectAssignment }
}

export interface ImportQueriesInput {
  datasourceId: string
  createdDatasource?: CreateDatasourceResponse
  persist: () => Promise<{ queries: Query[]; errorQueries: Query[] }>
}

export const importFromRequest = async ({
  datasourceId,
  createdDatasource,
  persist,
}: ImportQueriesInput) =>
  sdk.projects.doWithProjectAssignmentsLock(async () => {
    const result = await persist()
    const datasource = await sdk.datasources.get(datasourceId)
    const projectAssignment = await projectAssignmentResult(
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
        projectAssignment,
      ]),
    }
  })
