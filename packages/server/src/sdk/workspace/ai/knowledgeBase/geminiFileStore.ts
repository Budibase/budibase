import { HTTPError } from "@budibase/backend-core"
import { helpers } from "@budibase/shared-core"
import fetch from "node-fetch"
import environment from "../../../../environment"
import { getKeySettings } from "../configs/litellm"
import { getLiteLLMSessionId } from "../llm/requestSession"
import { GeminiRateLimitError, getGeminiRetryAt } from "../rag/geminiRateLimit"

interface CreateVectorStoreResponse {
  id?: string
}

interface RagIngestResponse {
  id: string
  status: "completed" | "in_progress" | "failed"
  vector_store_id: string
  file_id: string
  error?: string
}

export interface GeminiFileSearchResponse {
  candidates?: Array<{
    content?: { parts?: Array<{ text?: string }> }
    groundingMetadata?: {
      groundingChunks?: Array<{
        retrievedContext?: { text?: string; uri?: string }
      }>
    }
  }>
  usageMetadata?: { toolUsePromptTokenCount?: number }
}

interface RagSearchRetrievedContext {
  text?: string
  title?: string
  uri?: string
  mediaId?: string
  media_id?: string
  pageNumber?: number | string | null
  page_number?: number | string | null
}

interface RagSearchContent {
  text?: string
  retrievedContext?: RagSearchRetrievedContext
  retrieved_context?: RagSearchRetrievedContext
}

export interface RagSearchResultItem {
  id?: string | null
  file_id?: string | null
  filename?: string
  content?: RagSearchContent[] | string | null
  retrievedContext?: RagSearchRetrievedContext
  retrieved_context?: RagSearchRetrievedContext
}

interface RagSearchResponse {
  data?: RagSearchResultItem[]
}

interface GeminiFileStoreResponse {
  ok: boolean
  status: number
}

const RETRYABLE_STATUS_CODES = new Set([429, 500, 502, 503, 504])
const RETRY_DELAYS_MS = [500, 1500, 3000]
const GEMINI_CREDENTIAL_NAME = "budibase-gemini"

const isRetryableResponse = (response: GeminiFileStoreResponse) => {
  return !response.ok && RETRYABLE_STATUS_CODES.has(response.status)
}

const isRetryableFetchError = (error: unknown) => {
  return error instanceof Error && error.name === "FetchError"
}

const requestWithRetries = async <TResponse extends GeminiFileStoreResponse>(
  request: () => Promise<TResponse>
): Promise<TResponse> => {
  let attempt = 0

  while (true) {
    try {
      const response = await request()
      if (!isRetryableResponse(response) || attempt >= RETRY_DELAYS_MS.length) {
        return response
      }

      const delayMs = RETRY_DELAYS_MS[attempt]
      await helpers.wait(delayMs)
    } catch (error) {
      if (!isRetryableFetchError(error) || attempt >= RETRY_DELAYS_MS.length) {
        throw error
      }

      const delayMs = RETRY_DELAYS_MS[attempt]
      await helpers.wait(delayMs)
    }

    attempt++
  }
}

const handleNotOkResponse = async ({
  response,
  fallbackMessage,
  allowedStatuses = [],
}: {
  response: { ok: boolean; status: number; text: () => Promise<string> }
  fallbackMessage: string
  allowedStatuses?: number[]
}): Promise<void> => {
  if (response.ok || allowedStatuses.includes(response.status)) {
    return
  }

  const text = await response.text()
  throw new HTTPError(text || fallbackMessage, response.status)
}

const getCommonAuthHeaders = async () => {
  const { secretKey } = await getKeySettings()
  const authKey = environment.LITELLM_MASTER_KEY || secretKey
  return {
    "Content-Type": "application/json",
    Authorization: `Bearer ${authKey}`,
  }
}

export const isGeminiFileSearchConfigured = async () => {
  const response = await fetch(
    `${environment.LITELLM_URL}/credentials/by_name/${GEMINI_CREDENTIAL_NAME}`,
    {
      headers: await getCommonAuthHeaders(),
    }
  )
  if (response.status === 404) {
    return false
  }

  await handleNotOkResponse({
    response,
    fallbackMessage: "Failed to check Gemini credential in LiteLLM",
  })
  return true
}

export const guardGeminiFileSearchConfigured = async () => {
  if (!(await isGeminiFileSearchConfigured())) {
    throw new HTTPError("Gemini File Search is not configured in LiteLLM", 400)
  }
}

export async function createGeminiFileStore(name: string): Promise<string> {
  const response = await fetch(`${environment.LITELLM_URL}/v1/vector_stores`, {
    method: "POST",
    headers: await getCommonAuthHeaders(),
    body: JSON.stringify({
      name,
      custom_llm_provider: "gemini",
      litellm_credential_name: GEMINI_CREDENTIAL_NAME,
    }),
  })

  await handleNotOkResponse({
    response,
    fallbackMessage: "Failed to create Gemini file store",
  })

  const payload = (await response.json()) as CreateVectorStoreResponse
  if (!payload.id) {
    throw new HTTPError("Gemini file store creation did not return an id", 500)
  }

  return payload.id
}

export async function registerGeminiFileStore(vectorStoreId: string) {
  // LiteLLM otherwise persists the first ingest's custom_metadata as store defaults.
  const response = await fetch(`${environment.LITELLM_URL}/vector_store/new`, {
    method: "POST",
    headers: await getCommonAuthHeaders(),
    body: JSON.stringify({
      vector_store_id: vectorStoreId,
      custom_llm_provider: "gemini",
      litellm_credential_name: GEMINI_CREDENTIAL_NAME,
    }),
  })
  await handleNotOkResponse({
    response,
    fallbackMessage: "Failed to register Gemini file store",
  })
}

export type GeminiDocumentScope = "dev" | "prod" | "shared"
export type GeminiSearchScope = Exclude<GeminiDocumentScope, "shared">
const WORKSPACE_SCOPE_FIELD = "budibase_workspace_scope"

export async function deleteGeminiVectorStore(
  vectorStoreId: string,
  options: { allowNotFound?: boolean } = {}
): Promise<void> {
  const response = await requestWithRetries(async () =>
    fetch(
      `${environment.LITELLM_URL}/v1/vector_stores/${encodeURIComponent(vectorStoreId)}`,
      {
        method: "DELETE",
        headers: await getCommonAuthHeaders(),
        body: JSON.stringify({
          custom_llm_provider: "gemini",
          litellm_credential_name: GEMINI_CREDENTIAL_NAME,
        }),
      }
    )
  )

  await handleNotOkResponse({
    response,
    fallbackMessage: "Failed to delete Gemini vector store",
    allowedStatuses: options.allowNotFound === false ? [] : [404],
  })
}

const throwIfStoreAccessError = (status: number) => {
  if (status === 403) {
    throw new HTTPError(
      "Gemini file store is inaccessible (403 Forbidden). Use 'Reset store' to recreate it.",
      403
    )
  }
  if (status === 404) {
    throw new HTTPError(
      "Gemini file store was not found (404). Use 'Reset store' to recreate it.",
      404
    )
  }
}

export async function ingestGeminiFile({
  vectorStoreId,
  filename,
  mimetype,
  buffer,
  scope,
}: {
  vectorStoreId: string
  filename: string
  mimetype?: string
  buffer: Buffer
  scope?: GeminiDocumentScope
}): Promise<{ fileId: string }> {
  const response = await fetch(`${environment.LITELLM_URL}/v1/rag/ingest`, {
    method: "POST",
    headers: await getCommonAuthHeaders(),
    body: JSON.stringify({
      file: {
        filename,
        content: buffer.toString("base64"),
        content_type: mimetype || "application/octet-stream",
      },
      ingest_options: {
        name: filename,
        vector_store: {
          custom_llm_provider: "gemini",
          vector_store_id: vectorStoreId,
          litellm_credential_name: GEMINI_CREDENTIAL_NAME,
          ...(scope && {
            custom_metadata: [
              { key: WORKSPACE_SCOPE_FIELD, stringValue: scope },
            ],
          }),
        },
      },
    }),
  })

  if (response.status === 429) {
    const retryAfter = response.headers.get("Retry-After")
    const retryAt = getGeminiRetryAt(retryAfter)
    console.log("Gemini ingestion rate limit hit", {
      vectorStoreId,
      status: 429,
      retryAfter,
      retryAt,
    })
    throw new GeminiRateLimitError({
      message: (await response.text()) || "Gemini ingestion is rate limited",
      retryAt,
    })
  }

  if (!response.ok) {
    throwIfStoreAccessError(response.status)
  }

  await handleNotOkResponse({
    response,
    fallbackMessage: "Failed to ingest file into Gemini store",
  })

  const payload = (await response.json()) as RagIngestResponse
  if (payload.status === "failed" && payload.error) {
    if (
      payload.error.startsWith("Client error '429 Too Many Requests' for url '")
    ) {
      const retryAfter = response.headers.get("Retry-After")
      const retryAt = getGeminiRetryAt(retryAfter)
      console.log("Gemini ingestion rate limit hit", {
        vectorStoreId,
        status: 429,
        source: "upstream",
        retryAfter,
        retryAt,
      })
      throw new GeminiRateLimitError({
        message: payload.error,
        retryAt,
      })
    }
    console.error("Gemini ingest failed", { error: payload.error })
    if (payload.error.includes("fileSearchStores")) {
      if (payload.error.includes("403")) {
        throwIfStoreAccessError(403)
      }
      if (payload.error.includes("404")) {
        throwIfStoreAccessError(404)
      }
    }
    throw new HTTPError(payload.error, 500)
  }
  if (!payload.file_id) {
    throw new HTTPError("Gemini ingest did not return file_id", 500)
  }
  return {
    fileId: payload.file_id,
  }
}

export async function generateGeminiFileStoreAnswer({
  vectorStoreId,
  query,
  scope,
}: {
  vectorStoreId: string
  query: string
  scope: GeminiSearchScope
}): Promise<GeminiFileSearchResponse> {
  const response = await requestWithRetries(async () =>
    fetch(
      `${environment.LITELLM_URL}/models/budibase-gemini-file-search:generateContent`,
      {
        method: "POST",
        headers: await getCommonAuthHeaders(),
        body: JSON.stringify({
          contents: [
            {
              parts: [
                {
                  text: `Question: ${query}\nFind and quote the exact passages in the file contents that answer this question. Explain what they establish, including any uncertainty. Do not infer facts from filenames or titles. If the files do not contain the answer, say so.`,
                },
              ],
            },
          ],
          tools: [
            {
              fileSearch: {
                fileSearchStoreNames: [vectorStoreId],
                metadataFilter:
                  scope === "prod"
                    ? `${WORKSPACE_SCOPE_FIELD}="prod" OR ${WORKSPACE_SCOPE_FIELD}="shared"`
                    : `${WORKSPACE_SCOPE_FIELD}="dev" OR ${WORKSPACE_SCOPE_FIELD}="shared"`,
              },
            },
          ],
        }),
      }
    )
  )

  await handleNotOkResponse({
    response,
    fallbackMessage: "Failed to query Gemini file store",
  })

  return (await response.json()) as GeminiFileSearchResponse
}

export async function searchGeminiFileStore({
  vectorStoreId,
  query,
}: {
  vectorStoreId: string
  query: string
}): Promise<RagSearchResultItem[]> {
  const sessionId = getLiteLLMSessionId()
  const response = await requestWithRetries(async () =>
    fetch(
      `${environment.LITELLM_URL}/v1/vector_stores/${encodeURIComponent(
        vectorStoreId
      )}/search`,
      {
        method: "POST",
        headers: await getCommonAuthHeaders(),
        body: JSON.stringify({
          query,
          passthrough_on_no_deployment: true,
          model: "gemini/gemini-3.8-flash",
          ...(sessionId
            ? {
                litellm_session_id: sessionId,
                metadata: { session_id: sessionId },
              }
            : {}),
        }),
      }
    )
  )

  await handleNotOkResponse({
    response,
    fallbackMessage: "Failed to search Gemini vector store",
  })

  const payload = (await response.json()) as RagSearchResponse
  return payload.data || []
}

const requestGeminiDocument = async ({
  resource,
  method = "GET",
}: {
  resource: string
  method?: "GET" | "DELETE"
}) => {
  const { secretKey } = await getKeySettings()
  return requestWithRetries(() =>
    fetch(`${environment.LITELLM_URL}/gemini/v1beta/${resource}`, {
      method,
      headers: { "x-goog-api-key": secretKey },
    })
  )
}

export class GeminiIndexingFailedError extends Error {}

interface GeminiIndexedDocument {
  name: string
  displayName?: string
  state?: string
  customMetadata?: Array<{ key: string; stringValue?: string }>
}

export const findGeminiIndexedDocument = async ({
  storeId,
  indexedName,
}: {
  storeId: string
  indexedName: string
}): Promise<GeminiIndexedDocument | undefined> => {
  let pageToken: string | undefined
  do {
    const params = new URLSearchParams({ pageSize: "20" })
    if (pageToken) {
      params.set("pageToken", pageToken)
    }
    const response = await requestGeminiDocument({
      resource: `${storeId}/documents?${params}`,
    })
    await handleNotOkResponse({
      response,
      fallbackMessage: "Failed to locate the interrupted Gemini upload",
    })
    const result: {
      documents?: GeminiIndexedDocument[]
      nextPageToken?: string
    } = await response.json()
    const document = result.documents?.find(
      doc => doc.displayName === indexedName
    )
    if (document) {
      return document
    }
    pageToken = result.nextPageToken
  } while (pageToken)
}

export const readGeminiIndexedDocument = async ({
  storeId,
  document,
}: {
  storeId: string
  document: string
}): Promise<GeminiIndexedDocument> => {
  validateStoreDocument({ storeId, document })
  const response = await requestGeminiDocument({ resource: document })
  await handleNotOkResponse({
    response,
    fallbackMessage: "Failed to verify the indexed Gemini document",
  })
  return response.json()
}

export const hasGeminiDocumentScope = ({
  document,
  scope,
}: {
  document: GeminiIndexedDocument
  scope: GeminiDocumentScope
}) => {
  const tags = document.customMetadata?.filter(
    tag => tag.key === WORKSPACE_SCOPE_FIELD
  )
  return tags?.length === 1 && tags[0].stringValue === scope
}

export const resolveGeminiDocument = async (resource: string) => {
  if (resource.includes("/documents/")) {
    return resource
  }
  if (
    !/^fileSearchStores\/[\w-]+\/upload\/operations\/[\w-]+$/.test(resource)
  ) {
    throw new Error("Invalid Gemini upload operation")
  }
  const response = await requestGeminiDocument({ resource })
  await handleNotOkResponse({
    response,
    fallbackMessage: "Failed to check Gemini upload",
  })
  const operation: {
    done?: boolean
    response?: { documentName?: string }
    error?: object
  } = await response.json()
  if (!operation.done) {
    return undefined
  }
  if (operation.error || !operation.response?.documentName) {
    throw new GeminiIndexingFailedError(
      "Gemini failed to index the uploaded document"
    )
  }
  return operation.response.documentName
}

const validateStoreDocument = ({
  storeId,
  document,
}: {
  storeId: string
  document: string
}) => {
  const prefix = `${storeId}/documents/`
  if (
    !document.startsWith(prefix) ||
    !/^[\w-]+$/.test(document.slice(prefix.length))
  ) {
    throw new Error("Gemini document does not belong to the workspace store")
  }
}

export const deleteWorkspaceGeminiDocument = async ({
  storeId,
  document,
}: {
  storeId: string
  document: string
}) => {
  validateStoreDocument({ storeId, document })
  const response = await requestGeminiDocument({
    resource: `${document}?force=true`,
    method: "DELETE",
  })
  if (response.status === 404) {
    // A retry may follow a successful deletion and a failed database write.
    const payload: { error?: { status?: string; message?: string } } =
      await response
        .clone()
        .json()
        .catch(() => ({}))
    if (
      payload.error?.status === "NOT_FOUND" &&
      payload.error.message === "Documents does not exist"
    ) {
      return
    }
  }
  await handleNotOkResponse({
    response,
    fallbackMessage: "Failed to delete workspace Gemini document",
  })
}
