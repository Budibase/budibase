import {
  Datasource,
  DatasourcePlus,
  DatasourcePlusQueryResponse,
  EnrichedQueryJson,
  QueryJson,
} from "@budibase/types"
import { AsyncLocalStorage } from "node:async_hooks"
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

const transactionScope = new AsyncLocalStorage<{
  query: ExternalQuery
  onCommit: Array<() => void>
}>()

export function inExternalTransaction() {
  return transactionScope.getStore() !== undefined
}

export function afterExternalCommit(effect: () => void) {
  const transaction = transactionScope.getStore()
  if (transaction) {
    transaction.onCommit.push(effect)
  } else {
    effect()
  }
}

export async function withExternalTransactionScope<T>({
  datasource,
  run,
}: {
  datasource: Datasource
  run: () => Promise<T>
}): Promise<T> {
  const onCommit: Array<() => void> = []
  const result = await withExternalTransaction({
    datasource,
    required: true,
    run: query => transactionScope.run({ query, onCommit }, run),
  })
  for (const effect of onCommit) {
    try {
      effect()
    } catch (error) {
      console.error("Failed to publish a committed row change", error)
    }
  }
  return result
}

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
  required = false,
}: {
  datasource: Datasource
  required?: boolean
  run: (query: ExternalQuery) => Promise<T>
}): Promise<T> {
  const active = transactionScope.getStore()
  if (active) {
    if (required) {
      throw new Error("Nested SQL transactions are not supported")
    }
    return run(active.query)
  }
  const enriched = await sdk.datasources.enrich(datasource)
  const integration = await createQueryIntegration(enriched)
  if (!supportsTransactions(integration)) {
    if (required) {
      throw new Error("This datasource does not support transactions")
    }
    return run(makeExternalQuery)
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
    })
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
  const active = transactionScope.getStore()
  if (active) {
    return active.query(json)
  }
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
