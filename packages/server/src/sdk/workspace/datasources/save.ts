import { context, db as dbCore, HTTPError } from "@budibase/backend-core"
import { isCustomRestTemplateId } from "@budibase/shared-core"
import {
  SourceName,
  type UpdateDatasourceRequest,
  type CreateDatasourceRequest,
  type RestTemplateId,
  type Table,
  type Datasource,
} from "@budibase/types"
import sdk from "../.."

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

export const updateFromRequest = async ({
  datasourceId,
  body,
}: {
  datasourceId: string
  body: UpdateDatasourceRequest
}) =>
  sdk.projects.saveWithProjectAssignments(async () => {
    const db = context.getWorkspaceDB()
    const baseDatasource = await sdk.datasources.get(datasourceId)

    const isBudibaseSource =
      baseDatasource.type === dbCore.BUDIBASE_DATASOURCE_TYPE

    const dataSourceBody: Datasource = isBudibaseSource
      ? {
          name: body?.name,
          type: dbCore.BUDIBASE_DATASOURCE_TYPE,
          source: SourceName.BUDIBASE,
        }
      : body

    const datasource: Datasource = {
      ...baseDatasource,
      ...(await sdk.datasources.mergeConfigs(dataSourceBody, baseDatasource)),
    }
    if (datasource.source !== baseDatasource.source) {
      throw new HTTPError(
        "Cannot change the integration type of an existing datasource",
        400
      )
    }
    datasource.projectIds = await sdk.projects.resolveUpdatedProjectIds({
      projectIds: body.projectIds,
      currentProjectIds: baseDatasource.projectIds,
    })
    validateDatasourceEntities(datasource)

    // this block is specific to GSheets, if no auth set, set it back
    const auth = baseDatasource.config?.auth
    if (auth && !body.auth) {
      // don't strip auth config from DB
      datasource.config!.auth = auth
    }

    // check all variables are unique
    if (
      datasource.source === SourceName.REST &&
      !sdk.datasources.areRESTVariablesValid(datasource)
    ) {
      throw new HTTPError(
        "Duplicate dynamic/static variable names are invalid.",
        400
      )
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

    return { previousResource: baseDatasource, savedResource: datasource }
  })

export const createFromRequest = async (body: CreateDatasourceRequest) => {
  await validateCustomRestTemplate(body.datasource.restTemplateId)
  validateDatasourceEntities(body.datasource)
  const { datasource, errors } = await sdk.datasources.prepareForSave(body)

  const { projectAssignment } = await sdk.projects.saveWithProjectAssignments(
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

      return { savedResource: datasource }
    }
  )
  return { datasource, errors, projectAssignment }
}
