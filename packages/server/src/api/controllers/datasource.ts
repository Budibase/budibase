import {
  context,
  db as dbCore,
  events,
  HTTPError,
} from "@budibase/backend-core"
import {
  BuildSchemaFromSourceRequest,
  BuildSchemaFromSourceResponse,
  CreateDatasourceRequest,
  CreateDatasourceResponse,
  Datasource,
  DatasourcePlus,
  DatasourceRelationshipConfig,
  DeleteDatasourceResponse,
  Document,
  DocumentType,
  DynamicVariable,
  FetchDatasourceInfoRequest,
  FetchDatasourceInfoResponse,
  FetchDatasourceRelationshipInfoRequest,
  FetchDatasourceRelationshipInfoResponse,
  FetchDatasourceViewInfoRequest,
  FetchDatasourceViewInfoResponse,
  FetchDatasourcesResponse,
  FieldType,
  FindDatasourcesResponse,
  RelationshipFieldMetadata,
  RestAuthType,
  RestTemplateId,
  RowValue,
  SourceName,
  Table,
  UpdateDatasourceRequest,
  UpdateDatasourceResponse,
  UserCtx,
  VerifyDatasourceRequest,
  VerifyDatasourceResponse,
} from "@budibase/types"
import { isCustomRestTemplateId } from "@budibase/shared-core"
import { isEqual } from "lodash"
import { getQueryParams, getTableParams } from "../../db/utils"
import sdk from "../../sdk"
import { processTable } from "../../sdk/workspace/tables/getters"
import { invalidateCachedVariable } from "../../threads/utils"
import { assertDocumentIdType } from "../../utilities/documentId"
import { projectAssignmentResult } from "../../utilities/projects"
import { builderSocket } from "../../websockets"

async function clearOAuth2TokenCaches(datasource: Datasource) {
  const authConfigs = datasource.config?.authConfigs
  if (!authConfigs) return
  for (const config of authConfigs) {
    if (config.type === RestAuthType.OAUTH2 && config._id) {
      await sdk.oauth2.cleanStoredToken(config._id)
    }
  }
}

export async function fetch(ctx: UserCtx<void, FetchDatasourcesResponse>) {
  ctx.body = await sdk.datasources.fetch()
}

export async function verify(
  ctx: UserCtx<VerifyDatasourceRequest, VerifyDatasourceResponse>
) {
  const { datasource } = ctx.request.body
  const enrichedDatasource =
    await sdk.datasources.getAndMergeDatasource(datasource)
  const connector = await sdk.datasources.getConnector(enrichedDatasource)
  if (!connector.testConnection) {
    ctx.throw(400, "Connection information verification not supported")
  }
  const response = await connector.testConnection()

  ctx.body = {
    connected: response.connected,
    error: response.error,
  }
}

export async function information(
  ctx: UserCtx<FetchDatasourceInfoRequest, FetchDatasourceInfoResponse>
) {
  const { datasource } = ctx.request.body
  const enrichedDatasource =
    await sdk.datasources.getAndMergeDatasource(datasource)
  const connector = (await sdk.datasources.getConnector(
    enrichedDatasource
  )) as DatasourcePlus
  if (!connector.getTableNames) {
    ctx.throw(400, "Table name fetching not supported by datasource")
  }
  const tableNames = await connector.getTableNames()
  ctx.body = {
    tableNames: tableNames.sort(),
  }
}

export async function viewInformation(
  ctx: UserCtx<FetchDatasourceViewInfoRequest, FetchDatasourceViewInfoResponse>
) {
  const { datasource } = ctx.request.body
  let views: string[] = []
  let error: string | undefined

  try {
    const enrichedDatasource =
      await sdk.datasources.getAndMergeDatasource(datasource)
    const connector = (await sdk.datasources.getConnector(
      enrichedDatasource
    )) as DatasourcePlus

    if (connector.getViewNames) {
      views = await connector.getViewNames()
    } else {
      error = "View fetching not supported by datasource"
    }
  } catch (err) {
    error = (err as Error).message || "Unknown error"
  }

  ctx.body = {
    views: views.sort(),
    error,
  }
}

export async function getRelationshipInformation(
  ctx: UserCtx<
    FetchDatasourceRelationshipInfoRequest,
    FetchDatasourceRelationshipInfoResponse
  >
) {
  const { datasource } = ctx.request.body
  let relationships: DatasourceRelationshipConfig[] = []
  let error: string | undefined

  try {
    const enrichedDatasource =
      await sdk.datasources.getAndMergeDatasource(datasource)
    const connector = (await sdk.datasources.getConnector(
      enrichedDatasource
    )) as DatasourcePlus

    if (connector.getRelationships) {
      // Extract imported table names from datasource.entities
      const importedTableNames = Object.keys(datasource.entities || {})
      relationships = await connector.getRelationships(importedTableNames)
    } else {
      error = "Relationship fetching not supported by datasource"
    }
  } catch (err) {
    error = (err as Error).message || "Unknown error"
  }

  ctx.body = {
    relationships: relationships.sort((a, b) => a.label.localeCompare(b.label)),
    error,
  }
}

export async function buildSchemaFromSource(
  ctx: UserCtx<BuildSchemaFromSourceRequest, BuildSchemaFromSourceResponse>
) {
  const datasourceId = ctx.params.datasourceId
  const tablesFilter = ctx.request.body.tablesFilter

  const { datasource, errors } = await sdk.datasources.buildSchemaFromSource(
    datasourceId,
    tablesFilter
  )

  ctx.body = {
    datasource: await sdk.datasources.removeSecretSingle(datasource),
    errors,
  }
}

/**
 * Check for variables that have been updated or removed and invalidate them.
 */
async function invalidateVariables(
  existingDatasource: Datasource,
  updatedDatasource: Datasource
) {
  const existingVariables: DynamicVariable[] =
    existingDatasource.config?.dynamicVariables || []
  const updatedVariables: DynamicVariable[] =
    updatedDatasource.config?.dynamicVariables || []
  const toInvalidate = []

  if (!existingVariables) {
    return
  }

  if (!updatedVariables) {
    // invalidate all
    toInvalidate.push(...existingVariables)
  } else {
    // invaldate changed / removed
    existingVariables.forEach(existing => {
      const unchanged = updatedVariables.find(
        updated =>
          existing.name === updated.name &&
          existing.queryId === updated.queryId &&
          existing.value === updated.value
      )
      if (!unchanged) {
        toInvalidate.push(existing)
      }
    })
  }
  await invalidateCachedVariable(toInvalidate)
}

const isDatasourceEntity = (entity: unknown): entity is Table =>
  typeof entity === "object" && entity !== null && !Array.isArray(entity)

const validateDatasourceEntities = (datasource: Datasource) => {
  if (!datasource.entities) {
    return
  }

  for (const [name, entity] of Object.entries<unknown>(datasource.entities)) {
    if (!isDatasourceEntity(entity)) {
      throw new HTTPError(`Datasource entity '${name}' must be an object.`, 400)
    }
  }
}

const validateCustomRestTemplate = async (restTemplateId?: RestTemplateId) => {
  if (
    isCustomRestTemplateId(restTemplateId) &&
    !(await sdk.restTemplates.exists(restTemplateId))
  ) {
    throw new HTTPError("Custom REST template not found", 404)
  }
}

export async function update(
  ctx: UserCtx<UpdateDatasourceRequest, UpdateDatasourceResponse>
) {
  const datasourceId = ctx.params.datasourceId
  assertDocumentIdType(
    datasourceId,
    DocumentType.DATASOURCE,
    DocumentType.DATASOURCE_PLUS
  )
  if (ctx.request.body._id) {
    assertDocumentIdType(
      ctx.request.body._id,
      DocumentType.DATASOURCE,
      DocumentType.DATASOURCE_PLUS
    )
    if (ctx.request.body._id !== datasourceId) {
      ctx.throw(400, "Path and body ids do not match")
    }
  }
  const { baseDatasource, datasource, projectAssignment } =
    await sdk.projects.doWithProjectAssignmentsLock(() =>
      persistDatasourceUpdate(ctx)
    )
  await invalidateVariables(baseDatasource, ctx.request.body)
  await clearOAuth2TokenCaches(baseDatasource)
  await events.datasource.updated(datasource)
  ctx.message = "Datasource saved successfully."
  ctx.body = {
    projectAssignment,
    datasource: await sdk.datasources.removeSecretSingle(
      sdk.datasources.addDatasourceFlags(datasource)
    ),
  }
  builderSocket?.emitDatasourceUpdate(ctx, datasource)
  // send table updates if they have occurred
  if (datasource.entities) {
    for (let table of Object.values(datasource.entities)) {
      const oldTable = baseDatasource.entities?.[table.name]
      if (!oldTable || !isEqual(oldTable, table)) {
        table = await processTable(table)
        builderSocket?.emitTableUpdate(ctx, table, { includeOriginator: true })
      }
    }
  }
}

async function persistDatasourceUpdate(
  ctx: UserCtx<UpdateDatasourceRequest, UpdateDatasourceResponse>
) {
  const db = context.getWorkspaceDB()
  const datasourceId = ctx.params.datasourceId
  const baseDatasource = await sdk.datasources.get(datasourceId)

  const isBudibaseSource =
    baseDatasource.type === dbCore.BUDIBASE_DATASOURCE_TYPE

  const dataSourceBody: Datasource = isBudibaseSource
    ? {
        name: ctx.request.body?.name,
        type: dbCore.BUDIBASE_DATASOURCE_TYPE,
        source: SourceName.BUDIBASE,
      }
    : ctx.request.body

  let datasource: Datasource = {
    ...baseDatasource,
    ...(await sdk.datasources.mergeConfigs(dataSourceBody, baseDatasource)),
  }
  if (datasource.source !== baseDatasource.source) {
    ctx.throw(
      400,
      "Cannot change the integration type of an existing datasource"
    )
  }
  datasource.projectIds = await sdk.projects.resolveUpdatedProjectIds({
    projectIds: ctx.request.body.projectIds,
    currentProjectIds: baseDatasource.projectIds,
  })
  validateDatasourceEntities(datasource)

  // this block is specific to GSheets, if no auth set, set it back
  const auth = baseDatasource.config?.auth
  if (auth && !ctx.request.body.auth) {
    // don't strip auth config from DB
    datasource.config!.auth = auth
  }

  // check all variables are unique
  if (
    datasource.source === SourceName.REST &&
    !sdk.datasources.areRESTVariablesValid(datasource)
  ) {
    ctx.throw(400, "Duplicate dynamic/static variable names are invalid.")
  }

  if (baseDatasource.name !== datasource.name) {
    const queries = await sdk.queries.fetch({
      enrich: false,
      datasourceId,
    })
    await sdk.ai.agents.migrateQueryToolReferences(
      queries.map(query => ({
        existingDatasource: baseDatasource,
        updatedDatasource: datasource,
        existingQuery: query,
        updatedQuery: query,
      }))
    )
  }
  const persistDatasource = async () => {
    await validateCustomRestTemplate(datasource.restTemplateId)

    return await db.put(sdk.tables.populateExternalTableSchemas(datasource))
  }
  const restTemplateId = datasource.restTemplateId
  const response = isCustomRestTemplateId(restTemplateId)
    ? await sdk.restTemplates.withCustomRestTemplateLock({
        resource: restTemplateId,
        task: persistDatasource,
      })
    : await persistDatasource()
  datasource._rev = response.rev

  const projectAssignment = await projectAssignmentResult(
    sdk.projects.propagateProjectDependencyChanges({
      rootResourceId: datasource._id!,
      currentProjectIds: datasource.projectIds,
      previousProjectIds: baseDatasource.projectIds,
      previousResource: baseDatasource,
      savedResource: datasource,
    })
  )
  return { baseDatasource, datasource, projectAssignment }
}

export async function save(
  ctx: UserCtx<CreateDatasourceRequest, CreateDatasourceResponse>
) {
  const datasourceData = ctx.request.body.datasource
  if (datasourceData._id) {
    assertDocumentIdType(
      datasourceData._id,
      datasourceData.plus
        ? DocumentType.DATASOURCE_PLUS
        : DocumentType.DATASOURCE
    )
  }
  await validateCustomRestTemplate(ctx.request.body.datasource.restTemplateId)
  validateDatasourceEntities(ctx.request.body.datasource)
  const { datasource, errors } = await sdk.datasources.prepareForSave(
    ctx.request.body
  )

  const projectAssignment = await sdk.projects.doWithProjectAssignmentsLock(
    async () => {
      datasource.projectIds = await sdk.projects.resolveProjectIds(
        datasource.projectIds
      )
      validateDatasourceEntities(datasource)
      const persistDatasource = async () => {
        await validateCustomRestTemplate(datasource.restTemplateId)
        return await sdk.datasources.save({ datasource })
      }

      const restTemplateId = datasource.restTemplateId
      if (isCustomRestTemplateId(restTemplateId)) {
        await sdk.restTemplates.withCustomRestTemplateLock({
          resource: restTemplateId,
          task: persistDatasource,
        })
      } else {
        await persistDatasource()
      }

      return await projectAssignmentResult(
        sdk.projects.propagateProjectDependencyChanges({
          rootResourceId: datasource._id!,
          currentProjectIds: datasource.projectIds,
          previousProjectIds: [],
          savedResource: datasource,
        })
      )
    }
  )

  await events.datasource.created(datasource)
  ctx.body = {
    projectAssignment,
    datasource: await sdk.datasources.removeSecretSingle(
      sdk.datasources.addDatasourceFlags(datasource)
    ),
    errors,
  }
  builderSocket?.emitDatasourceUpdate(ctx, datasource)
}

async function destroyInternalTablesBySourceId(datasourceId: string) {
  const db = context.getWorkspaceDB()

  // Get all internal tables
  const internalTables = await db.allDocs<Table>(
    getTableParams(null, {
      include_docs: true,
    })
  )

  // Filter by datasource and return the docs.
  const datasourceTableDocs = internalTables.rows.reduce(
    (acc: Table[], table) => {
      if (table.doc?.sourceId == datasourceId) {
        acc.push(table.doc)
      }
      return acc
    },
    []
  )

  function updateRevisions(deletedLinks: RelationshipFieldMetadata[]) {
    for (const link of deletedLinks) {
      datasourceTableDocs.forEach((doc: Document) => {
        if (doc._id === link.tableId) {
          doc._rev = link.tableRev
        }
      })
    }
  }

  // Destroy the tables.
  for (const table of datasourceTableDocs) {
    const deleted = await sdk.tables.internal.destroy(table)
    // Update the revisions of any tables that remain to be deleted
    const deletedLinks: RelationshipFieldMetadata[] = Object.values(
      deleted.table.schema
    )
      .filter(field => field.type === FieldType.LINK)
      .map(field => field as RelationshipFieldMetadata)
    updateRevisions(deletedLinks)
  }
}

export async function destroy(ctx: UserCtx<void, DeleteDatasourceResponse>) {
  const db = context.getWorkspaceDB()
  const datasourceId = ctx.params.datasourceId
  assertDocumentIdType(
    datasourceId,
    DocumentType.DATASOURCE,
    DocumentType.DATASOURCE_PLUS
  )

  const datasource = await sdk.datasources.get(datasourceId)
  // Delete all queries for the datasource

  await sdk.rowActions.deleteAllForDatasource(datasourceId)

  if (datasource.type === dbCore.BUDIBASE_DATASOURCE_TYPE) {
    await destroyInternalTablesBySourceId(datasourceId)
  } else {
    const queries = await db.allDocs<RowValue>(getQueryParams(datasourceId))
    await db.bulkDocs(
      queries.rows.map(row => ({
        _id: row.id,
        _rev: row.value.rev,
        _deleted: true,
      }))
    )
  }

  // delete the datasource
  await clearOAuth2TokenCaches(datasource)
  await db.remove(datasourceId, ctx.params.revId)
  await events.datasource.deleted(datasource)

  ctx.body = { message: `Datasource deleted.` }
  builderSocket?.emitDatasourceDeletion(ctx, datasourceId)
}

export async function find(ctx: UserCtx<void, FindDatasourcesResponse>) {
  const datasource = await sdk.datasources.get(ctx.params.datasourceId)
  ctx.body = await sdk.datasources.removeSecretSingle(datasource)
}
