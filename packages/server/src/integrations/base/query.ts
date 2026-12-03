import {
  Datasource,
  DatasourcePlus,
  DatasourcePlusQueryResponse,
  EnrichedQueryJson,
  QueryJson,
} from "@budibase/types"
import sdk from "../../sdk"
import { enrichQueryJson } from "../../sdk/workspace/rows/utils"
import { getIntegration, isDatasourcePlus } from "../index"

function isEnriched(
  json: QueryJson | EnrichedQueryJson
): json is EnrichedQueryJson {
  return "datasource" in json
}

export type ExternalQuery = (
  json: QueryJson | EnrichedQueryJson
) => Promise<DatasourcePlusQueryResponse>

export type TransactionQuery = DatasourcePlus["query"]

interface TransactionalDatasource extends DatasourcePlus {
  transaction<T>(run: (query: TransactionQuery) => Promise<T>): Promise<T>
}

function supportsTransactions(
  integration: DatasourcePlus
): integration is TransactionalDatasource {
  return (
    "transaction" in integration &&
    typeof integration.transaction === "function"
  )
}

export async function withExternalTransaction<T>({
  datasource,
  run,
}: {
  datasource: Datasource
  run: (query: ExternalQuery, transactional: boolean) => Promise<T>
}): Promise<T> {
  const enriched = await sdk.datasources.enrich(datasource)
  const integration = await createQueryIntegration(enriched)
  if (!supportsTransactions(integration)) {
    return run(makeExternalQuery, false)
  }

  return integration.transaction(query =>
    run(async json => {
      const enrichedJson = isEnriched(json) ? json : await enrichQueryJson(json)
      if (
        !enrichedJson.datasource ||
        enrichedJson.datasource._id !== enriched._id
      ) {
        throw new Error("Transaction queries must use the same datasource")
      }
      return query(enrichedJson)
    }, true)
  )
}

async function createQueryIntegration(datasource: Datasource) {
  const createIntegration = await getIntegration(datasource.source)
  const integration = await createIntegration(datasource.config)

  if (!isDatasourcePlus(integration)) {
    throw "Datasource does not support query."
  }
  return integration
}

export async function makeExternalQuery(
  json: QueryJson | EnrichedQueryJson
): Promise<DatasourcePlusQueryResponse> {
  if (!isEnriched(json)) {
    json = await enrichQueryJson(json)
    if (json.datasource) {
      json.datasource = await sdk.datasources.enrich(json.datasource)
    }
  }

  if (!json.datasource) {
    throw new Error("No datasource provided for external query")
  }

  const integration = await createQueryIntegration(json.datasource)

  return integration.query(json)
}
