import postgres from "./postgres"
import dynamodb from "./dynamodb"
import mongodb from "./mongodb"
import elasticsearch from "./elasticsearch"
import couchdb from "./couchdb"
import sqlServer from "./microsoftSqlServer"
import s3 from "./s3"
import airtable from "./airtable"
import mysql from "./mysql"
import rest from "./rest"
import googlesheets from "./googlesheets"
import firebase from "./firebase"
import redis from "./redis"
import snowflake from "./snowflake"
import oracle from "./oracle"
import {
  SourceName,
  Integration,
  PluginType,
  IntegrationBase,
  DatasourcePlus,
  Datasource,
} from "@budibase/types"
import type { TransactionQuery } from "./base/query"
import type { IntegrationFactory } from "../utilities/pluginRunner"
import { getDatasourcePlugin } from "../utilities/fileSystem"
import env from "../environment"
import cloneDeep from "lodash/cloneDeep"
import sdk from "../sdk"

const DEFINITIONS: Record<SourceName, Integration | undefined> = {
  [SourceName.POSTGRES]: postgres.schema,
  [SourceName.DYNAMODB]: dynamodb.schema,
  [SourceName.MONGODB]: mongodb.schema,
  [SourceName.ELASTICSEARCH]: elasticsearch.schema,
  [SourceName.COUCHDB]: couchdb.schema,
  [SourceName.SQL_SERVER]: sqlServer.schema,
  [SourceName.S3]: s3.schema,
  [SourceName.MYSQL]: mysql.schema,
  [SourceName.REST]: rest.schema,
  [SourceName.FIRESTORE]: firebase.schema,
  [SourceName.GOOGLE_SHEETS]: googlesheets.schema,
  [SourceName.REDIS]: redis.schema,
  [SourceName.SNOWFLAKE]: snowflake.schema,
  [SourceName.ORACLE]: oracle.schema,
  /* deprecated - not available through UI */
  [SourceName.AIRTABLE]: airtable.schema,
  /* un-used */
  [SourceName.BUDIBASE]: undefined,
}

interface IntegrationBaseConstructor {
  new (...args: any[]): IntegrationBase
  prototype: IntegrationBase
}
export function isDatasourcePlus(
  integration: IntegrationBase
): integration is DatasourcePlus {
  return "query" in integration && typeof integration.query === "function"
}

const INTEGRATIONS: Record<SourceName, IntegrationBaseConstructor | undefined> =
  {
    [SourceName.POSTGRES]: postgres.integration,
    [SourceName.DYNAMODB]: dynamodb.integration,
    [SourceName.MONGODB]: mongodb.integration,
    [SourceName.ELASTICSEARCH]: elasticsearch.integration,
    [SourceName.COUCHDB]: couchdb.integration,
    [SourceName.SQL_SERVER]: sqlServer.integration,
    [SourceName.S3]: s3.integration,
    [SourceName.MYSQL]: mysql.integration,
    [SourceName.REST]: rest.integration,
    [SourceName.FIRESTORE]: firebase.integration,
    [SourceName.GOOGLE_SHEETS]: googlesheets.integration,
    [SourceName.REDIS]: redis.integration,
    [SourceName.SNOWFLAKE]: snowflake.integration,
    [SourceName.ORACLE]: oracle.integration,
    /* deprecated - not available through UI */
    [SourceName.AIRTABLE]: airtable.integration,
    /* un-used */
    [SourceName.BUDIBASE]: undefined,
  }

interface TransactionalIntegration extends DatasourcePlus {
  transaction<T>(run: (query: TransactionQuery) => Promise<T>): Promise<T>
}

export function supportsTransactions(
  integration: IntegrationBase
): integration is TransactionalIntegration {
  return (
    isDatasourcePlus(integration) &&
    "transaction" in integration &&
    typeof integration.transaction === "function"
  )
}

export function isTransactional(datasource: Datasource): boolean {
  const integration = INTEGRATIONS[datasource.source]
  return integration ? supportsTransactions(integration.prototype) : false
}

export async function getDefinition(
  source: SourceName
): Promise<Integration | undefined> {
  // check if its integrated, faster
  const definition = DEFINITIONS[source]
  if (definition) {
    return definition
  }
  const allDefinitions = await getDefinitions()
  return allDefinitions[source]
}

export async function getDefinitions() {
  const pluginSchemas: { [key: string]: Integration } = {}
  if (env.SELF_HOSTED) {
    const plugins = await sdk.plugins.fetch(PluginType.DATASOURCE)
    // extract the actual schema from each custom
    for (let plugin of plugins) {
      const sourceId = plugin.name
      pluginSchemas[sourceId] = {
        ...plugin.schema["schema"],
        custom: true,
      }
      if (plugin.iconUrl) {
        pluginSchemas[sourceId].iconUrl = plugin.iconUrl
      }
    }
  }
  return {
    ...cloneDeep(DEFINITIONS),
    ...pluginSchemas,
  }
}

export async function getIntegration(
  integration: SourceName
): Promise<IntegrationFactory> {
  if (INTEGRATIONS[integration]) {
    const Integration = INTEGRATIONS[integration]
    return async config => new Integration(config)
  }
  if (env.SELF_HOSTED) {
    const plugins = await sdk.plugins.fetch(PluginType.DATASOURCE)
    for (let plugin of plugins) {
      if (plugin.name === integration) {
        return await getDatasourcePlugin(plugin)
      }
    }
  }
  throw new Error(`No datasource implementation found called: "${integration}"`)
}

export default {
  getDefinitions,
  getIntegration,
}
