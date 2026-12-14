import { auth, cache, context } from "@budibase/backend-core"
import { applyBaseUrl } from "@budibase/shared-core"
import {
  findHBSBlocks,
  iifeWrapper,
  processObjectSync,
  processStringSync,
} from "@budibase/string-templates"
import {
  Datasource,
  Query,
  QueryVerb,
  RestPreviewConfig,
  RestQueryFields,
  Row,
  SourceName,
  type SqlDatasource,
  SSOUser,
} from "@budibase/types"
import { cloneDeep } from "lodash/fp"
import { getGlobalIDFromUserMetadataID } from "../db/utils"
import { getIntegration } from "../integrations"
import { IsolatedVM } from "../jsRunner/vm"
import sdk from "../sdk"
import {
  QueryEvent,
  QueryEventCtx,
  QueryResponse,
  QueryVariable,
  WorkerCallback,
} from "./definitions"
import { default as threadUtils } from "./utils"

threadUtils.threadSetup()

import { interpolateSQL } from "../integrations/queries/sql"
import { isSQL } from "../integrations/utils"

const createEnvironmentValueMasker = (envVars: Record<string, string>) => {
  const maskString = (value: string) =>
    Object.entries(envVars)
      .sort(([, left], [, right]) => right.length - left.length)
      .reduce(
        (maskedValue, [name, envValue]) =>
          envValue
            ? maskedValue.replaceAll(envValue, `{{ env.${name} }}`)
            : maskedValue,
        value
      )

  const mask = (value: unknown): unknown => {
    if (typeof value === "string") {
      return maskString(value)
    }
    if (Array.isArray(value)) {
      return value.map(mask)
    }
    if (value && typeof value === "object") {
      return Object.fromEntries(
        Object.entries(value).map(([key, item]) => [
          maskString(key),
          mask(item),
        ])
      )
    }
    return value
  }
  return mask
}

class QueryRunner {
  datasource: Datasource
  queryVerb: QueryVerb
  queryId: string
  fields: any
  parameters: any
  parameterBindings: Set<string>
  pagination: any
  transformer: string | null
  cachedVariables: any[]
  ctx?: QueryEventCtx
  queryResponse: any
  nullDefaultSupport: boolean
  noRecursiveQuery: boolean
  hasRerun: boolean
  hasRefreshedOAuth: boolean
  hasDynamicVariables: boolean
  schema: any
  includeRequest: boolean
  previewConfig?: RestPreviewConfig

  constructor(input: QueryEvent, flags = { noRecursiveQuery: false }) {
    this.datasource = input.datasource
    this.queryVerb = input.queryVerb
    this.fields = input.fields
    this.parameters = input.parameters
    this.parameterBindings = new Set(input.parameterBindings)
    this.pagination = input.pagination
    this.transformer = input.transformer
    this.queryId = input.queryId!
    this.schema = input.schema
    this.nullDefaultSupport = !!input.nullDefaultSupport
    this.includeRequest = !!input.includeRequest
    this.previewConfig = input.previewConfig
    this.noRecursiveQuery = flags.noRecursiveQuery
    this.cachedVariables = []
    // Additional context items for enrichment
    this.ctx = input.ctx
    // allows the response from a query to be stored throughout this
    // execution so that if it needs to be re-used for another variable
    // it can be
    this.queryResponse = {}
    this.hasRerun = false
    this.hasRefreshedOAuth = false
    this.hasDynamicVariables = false
  }

  async execute(): Promise<QueryResponse> {
    let {
      datasource,
      fields,
      queryVerb,
      transformer,
      schema,
      nullDefaultSupport,
    } = this
    let datasourceClone = cloneDeep(datasource)
    let fieldsClone = cloneDeep(fields)
    const enrichOptions = {
      allowJS: datasourceClone.source === SourceName.REST,
      restFields: datasourceClone.source === SourceName.REST,
    }

    const previewSource = this.includeRequest
      ? cloneDeep(fieldsClone)
      : undefined

    const createIntegration = await getIntegration(datasourceClone.source)
    if (!createIntegration) {
      throw "Integration type does not exist."
    }

    if (datasourceClone.config?.authConfigs) {
      const updatedConfigs = []
      for (let config of datasourceClone.config.authConfigs) {
        updatedConfigs.push(await sdk.queries.enrichContext(config, this.ctx))
      }
      datasourceClone.config.authConfigs = updatedConfigs
    }

    // pre-query, make sure datasource variables are added to parameters
    const parameters = await this.addDatasourceVariables()

    // Enrich the parameters with the addition context items.
    // 'user' is now a reserved variable key in mapping parameters
    const enrichedParameters = await this.enrichParameters(parameters)
    const enrichedContext = { ...enrichedParameters, ...this.ctx }

    // Parse global headers
    if (datasourceClone.config?.defaultHeaders) {
      datasourceClone.config.defaultHeaders = await sdk.queries.enrichContext(
        datasourceClone.config.defaultHeaders,
        enrichedContext
      )
    }

    // Base URL resolution for template datasources
    // Swap the base URL before field enrichment. Enrich config.url first so
    // static variable bindings (e.g. {{host}}) are resolved to their actual
    // values before being passed to applyBaseUrl.
    if (
      (datasourceClone.restTemplateId || datasourceClone.restTemplate) &&
      datasourceClone.config?.url
    ) {
      const resolvedConfigUrl = processStringSync(
        datasourceClone.config.url,
        enrichedContext,
        { noEscaping: true, noHelpers: true }
      )
      if (resolvedConfigUrl) {
        fieldsClone.path = applyBaseUrl(fieldsClone.path, resolvedConfigUrl)
      }
    }
    const integration = await createIntegration(datasourceClone.config)
    integration.defineTypeCastingFromSchema?.(schema)

    let query: Record<string, any>
    let preview:
      | { fields: RestQueryFields; config?: RestPreviewConfig }
      | undefined

    // Handle SQL pagination bindings
    let paginationEnrichedContext = enrichedContext
    if (
      isSQL(datasourceClone) &&
      this.pagination &&
      fieldsClone.pagination?.enabled
    ) {
      // Add pagination bindings to context using the configured binding names
      const { offsetBinding, limitBinding } = fieldsClone.pagination
      const paginationCopy = { ...paginationEnrichedContext } as Record<
        string,
        any
      >

      // For SQL queries, pagination object contains { page/offset, limit }
      if (this.pagination.limit && limitBinding) {
        paginationCopy[limitBinding] = this.pagination.limit
      }

      // Convert page-based pagination to offset (page 1 = offset 0)
      if (offsetBinding) {
        let offsetValue = 0
        if (this.pagination.page && this.pagination.limit) {
          const pageNum = Math.max(1, this.pagination.page)
          offsetValue = (pageNum - 1) * this.pagination.limit
        } else if (this.pagination.offset != null) {
          offsetValue = this.pagination.offset
        }
        paginationCopy[offsetBinding] = offsetValue
      }

      paginationEnrichedContext = paginationCopy
    }

    // handle SQL injections by interpolating the variables
    if (isSQL(datasourceClone)) {
      query = await interpolateSQL(
        datasource.source,
        fieldsClone,
        paginationEnrichedContext,
        integration as SqlDatasource,
        {
          nullDefaultSupport,
        }
      )
    } else {
      const rawPath = fieldsClone.path
      query = await sdk.queries.enrichContext(
        fieldsClone,
        enrichedContext,
        enrichOptions
      )
      if (datasourceClone.source === SourceName.REST) {
        query.rawPath = rawPath
      }
      if (this.includeRequest && previewSource) {
        preview = await this.buildPreview(
          previewSource,
          enrichedParameters
        ).catch(err => {
          console.warn("Failed to build request preview", err)
          return undefined
        })
      }
    }
    // Add pagination values for REST queries
    if (this.pagination) {
      query.paginationValues = this.pagination
    }

    const fn = integration[queryVerb]
    if (!fn) {
      throw new Error(
        `Datasource integration does not support verb: ${queryVerb}`
      )
    }

    let output = threadUtils.formatResponse(
      await fn.bind(integration)(query, {
        includeRequest: this.includeRequest,
        previewFields: preview?.fields,
        previewConfig: preview?.config,
      })
    )
    let rows = output as Row[],
      info = undefined,
      extra = undefined,
      pagination = undefined
    if (threadUtils.hasExtraData(output)) {
      rows = output.data
      info = output.info
      extra = output.extra
      pagination = output.pagination
    }

    // We avoid invoking the transformer if it's trivial because there is a cost
    // to passing data in and out of the isolate, especially for MongoDB where
    // we have to bson serialise/deserialise the data.
    const hasTransformer =
      transformer != null &&
      transformer.length > 0 &&
      transformer.trim() !== "return data" &&
      transformer.trim() !== "return data;"

    if (transformer && hasTransformer) {
      transformer = iifeWrapper(transformer)
      let vm = new IsolatedVM()
      if (datasource.source === SourceName.MONGODB) {
        vm = vm.withParsingBson(rows)
      }
      const ctx = { data: rows, params: enrichedParameters }
      rows = vm.withContext(ctx, () => vm.execute(transformer!))
    }

    // if the request fails we retry once, invalidating the cached value
    if (info && info.code >= 400 && !this.hasRerun) {
      if (
        this.ctx?.user?.provider &&
        info.code === 401 &&
        !this.hasRefreshedOAuth
      ) {
        await this.refreshOAuth2(this.ctx)
        this.hasRefreshedOAuth = true
      } else {
        this.hasRerun = true
      }
      await threadUtils.invalidateCachedVariable(this.cachedVariables)
      return this.execute()
    }

    // needs to an array for next step
    if (rows === null) {
      rows = []
    } else if (!Array.isArray(rows)) {
      rows = [rows]
    }

    // map into JSON if just raw primitive here
    if (rows.find((row: any) => typeof row !== "object")) {
      rows = rows.map((value: any) => ({ value }))
    }

    // get all the potential fields in the schema
    const keysSet: Set<string> = new Set()
    rows.forEach(row => {
      const keys = Object.keys(row)
      keys.forEach(key => keysSet.add(key))
    })
    const keys: string[] = [...keysSet]

    if ("end" in integration && typeof integration.end === "function") {
      integration.end()
    }

    return { rows, keys, info, extra, pagination }
  }

  async runAnotherQuery(
    queryId: string,
    currentParameters: Record<string, any>
  ) {
    currentParameters = { ...currentParameters }
    const db = context.getWorkspaceDB()
    const query = await db.get<Query>(queryId)
    const datasource = await sdk.datasources.get(query.datasourceId, {
      enriched: true,
    })
    // enrich parameters with dynamic queries defaults
    const defaultParams = query.parameters || []
    const parameterBindings = new Set(this.parameterBindings)
    for (let param of defaultParams) {
      if (
        currentParameters[param.name] == null ||
        currentParameters[param.name] === ""
      ) {
        currentParameters[param.name] = param.default
        parameterBindings.add(param.name)
      }
    }
    return new QueryRunner(
      {
        schema: query.schema,
        queryVerb: query.queryVerb,
        fields: query.fields,
        transformer: query.transformer,
        nullDefaultSupport: query.nullDefaultSupport,
        ctx: this.ctx,
        parameters: currentParameters,
        parameterBindings: [...parameterBindings],
        datasource,
        queryId,
      },
      { noRecursiveQuery: true }
    ).execute()
  }

  async refreshOAuth2(ctx: any) {
    const { oauth2, providerType, _id } = ctx.user
    const { configId } = ctx.auth

    if (!providerType || !oauth2?.refreshToken) {
      throw new Error("No refresh token found for authenticated user")
    }

    const resp = await auth.refreshOAuthToken(
      oauth2.refreshToken,
      providerType,
      configId
    )

    // Refresh session flow. Should be in same location as refreshOAuthToken
    // There are several other properties available in 'resp'
    if (!resp.err) {
      const globalUserId = getGlobalIDFromUserMetadataID(_id)
      await auth.updateUserOAuth(globalUserId, resp)
      if (!this.ctx) {
        this.ctx = {}
      }
      this.ctx.user = (await cache.user.getUser({
        userId: globalUserId,
      })) as SSOUser
    } else {
      // In this event the user may have oAuth issues that
      // could require re-authenticating with their provider.
      let errorMessage = resp.err.data ? resp.err.data : resp.err.toString()
      throw new Error(
        "OAuth2 access token could not be refreshed: " + errorMessage
      )
    }

    return resp
  }

  async getDynamicVariable(variable: QueryVariable) {
    let { parameters } = this
    const queryId = variable.queryId,
      name = variable.name
    let value = await threadUtils.getCachedVariable(queryId, name)
    if (!value) {
      value = this.queryResponse[queryId]
        ? this.queryResponse[queryId]
        : await this.runAnotherQuery(queryId, parameters)
      // store incase this query is to be called again
      this.queryResponse[queryId] = value
      await threadUtils.storeDynamicVariable(queryId, name, value)
    } else {
      this.cachedVariables.push({ queryId, name })
    }
    return value
  }

  // Builds the display-oriented preview
  async enrichParameters(parameters: Record<string, unknown>) {
    if (
      this.datasource.source !== SourceName.REST ||
      !this.parameterBindings.size
    ) {
      return sdk.queries.enrichContext(parameters, this.ctx)
    }
    const regular: Record<string, unknown> = {}
    const bindings: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(parameters)) {
      const target = this.parameterBindings.has(key) ? bindings : regular
      Object.defineProperty(target, key, {
        value,
        enumerable: true,
        writable: true,
        configurable: true,
      })
    }
    return {
      ...(await sdk.queries.enrichContext(regular, this.ctx)),
      ...(await sdk.queries.enrichContext(bindings, this.ctx, {
        allowJS: true,
      })),
    }
  }

  async buildPreview(
    fields: RestQueryFields,
    enrichedParameters: Record<string, unknown>
  ): Promise<{ fields: RestQueryFields; config?: RestPreviewConfig }> {
    const envVars = context.getEnvironmentVariables() || {}
    const maskedEnv = Object.fromEntries(
      Object.keys(envVars).map(name => [name, `{{ env.${name} }}`])
    )
    const maskEnvironmentValue = createEnvironmentValueMasker(envVars)
    return context.doInEnvironmentContext(maskedEnv, async () => {
      const previewParameters = Object.fromEntries(
        Object.entries(enrichedParameters).map(([name, value]) => [
          name,
          maskEnvironmentValue(value),
        ])
      )
      const previewContext = { ...previewParameters, ...this.ctx }
      const config = this.previewConfig
        ? (processObjectSync(
            cloneDeep(this.previewConfig),
            {
              env: maskedEnv,
            },
            {
              onlyFound: true,
            }
          ) as RestPreviewConfig)
        : undefined
      if (config?.defaultHeaders) {
        config.defaultHeaders = await sdk.queries.enrichContext(
          config.defaultHeaders,
          previewContext
        )
      }
      // Mirrors the template base URL rewrite applied to the real request
      if (
        (this.datasource.restTemplateId || this.datasource.restTemplate) &&
        config?.url
      ) {
        const resolvedConfigUrl = processStringSync(
          config.url,
          previewContext,
          {
            noEscaping: true,
            noHelpers: true,
            onlyFound: true,
          }
        )
        if (resolvedConfigUrl) {
          fields.path = applyBaseUrl(fields.path ?? "", resolvedConfigUrl)
        }
      }
      return {
        fields: await sdk.queries.enrichContext(fields, previewContext, {
          allowJS: this.datasource.source === SourceName.REST,
          restFields: this.datasource.source === SourceName.REST,
        }),
        config,
      }
    })
  }

  async addDatasourceVariables() {
    let { datasource, parameters, fields } = this
    if (!datasource || !datasource.config) {
      return parameters
    }

    const staticVars = datasource.config.staticVariables || {}
    const dynamicVars = datasource.config.dynamicVariables || []
    for (let [staticBindingKey, staticBindingValue] of Object.entries(
      staticVars
    )) {
      // Static variables are literal values - one containing a binding is
      // not permitted and never applied
      if (findHBSBlocks(String(staticBindingValue)).length > 0) {
        continue
      }
      const namedValue = parameters[staticBindingKey]
      const shouldOverrideNamed =
        namedValue == null ||
        namedValue === "" ||
        this.doesStaticBindingMatchLocal(namedValue, staticBindingKey)
      if (shouldOverrideNamed) {
        parameters[staticBindingKey] = staticBindingValue
        this.parameterBindings.delete(staticBindingKey)
      }
      for (const [localBindingName, localBindingValue] of Object.entries(
        parameters
      )) {
        if (localBindingName === staticBindingKey) {
          continue
        }
        if (
          this.doesStaticBindingMatchLocal(localBindingValue, staticBindingKey)
        ) {
          parameters[localBindingName] = staticBindingValue
          this.parameterBindings.delete(localBindingName)
        }
      }
    }
    if (!this.noRecursiveQuery) {
      // need to see if this uses any variables
      const stringFields = JSON.stringify(fields)
      const foundVars = dynamicVars.filter((variable: QueryVariable) => {
        // don't allow a query to use its own dynamic variable (loop)
        if (variable.queryId === this.queryId) {
          return false
        }
        // look for {{ variable }} but allow spaces between handlebars
        const regex = new RegExp(`{{[ ]*${variable.name}[ ]*}}`)
        return regex.test(stringFields)
      })
      const dynamics = foundVars.map((dynVar: QueryVariable) =>
        this.getDynamicVariable(dynVar)
      )
      const responses = await Promise.all(dynamics)
      for (let i = 0; i < foundVars.length; i++) {
        const variable = foundVars[i]
        parameters[variable.name] = processStringSync(
          variable.value,
          {
            data: responses[i].rows,
            info: responses[i].extra,
          },
          {
            escapeNewlines: true,
          }
        )
        this.parameterBindings.delete(variable.name)
        // make sure its known that this uses dynamic variables in case it fails
        this.hasDynamicVariables = true
      }
    }
    return parameters
  }

  doesStaticBindingMatchLocal(value: unknown, staticBindingName: string) {
    if (typeof value !== "string") {
      return false
    }
    const trimmed = value.trim()
    const [block] = findHBSBlocks(trimmed)
    if (!block || block !== trimmed) {
      return false
    }
    const isTriple = block.startsWith("{{{") && block.endsWith("}}}")
    const braceLength = isTriple ? 3 : 2
    if (block.length <= braceLength * 2) {
      return false
    }
    const cleanedBinding = block
      .slice(braceLength, -braceLength)
      .replace(/\s+/g, "")
    const target = staticBindingName.replace(/\s+/g, "")
    return cleanedBinding === target
  }
}

export function execute(input: QueryEvent, callback: WorkerCallback) {
  const run = async () => {
    const Runner = new QueryRunner(input)
    try {
      const response = await Runner.execute()
      callback(null, response)
    } catch (err) {
      callback(err)
    }
  }
  context.doInWorkspaceContext(input.appId!, async () => {
    if (input.environmentVariables) {
      return context.doInEnvironmentContext(input.environmentVariables, () => {
        return run()
      })
    } else {
      return run()
    }
  })
}
