import {
  context,
  db as dbCore,
  events,
  HTTPError,
  locks,
  objectStore,
} from "@budibase/backend-core"
import {
  DocumentType,
  Document,
  GeminiKnowledgeBase,
  KnowledgeBase,
  KnowledgeBaseFileDocument,
  LockName,
  LockType,
} from "@budibase/types"
import { ObjectStoreBuckets } from "../../../../constants"
import {
  GeminiRateLimitError,
  extendGeminiIngestionCooldown,
  throwIfGeminiIngestionCoolingDown,
} from "../rag/geminiRateLimit"
import { enqueueWorkspaceGeminiSync } from "../rag/ragQueue"
import { syncKeyVectorStores } from "../configs/litellm"
import { prepareTabularKnowledgeFileForRagIngestion } from "../rag/processors/tabularText"
import { listKnowledgeBaseFileDocuments } from "./files"
import {
  createGeminiFileStore,
  deleteGeminiVectorStore,
  ingestGeminiFile,
  GeminiIndexingFailedError,
  resolveGeminiDocument,
  deleteWorkspaceGeminiDocument,
} from "./geminiFileStore"

interface IndexedFile {
  fileId: string
  objectStoreKey: string
  sourceId: string
  processedAt?: string
}

export interface WorkspaceGeminiStore extends Document {
  storeId?: string
  files: IndexedFile[]
  failures?: Record<
    string,
    {
      objectStoreKey: string
      message: string
      attempts?: number
      retryAt?: number
    }
  >
  upload?: {
    fileId: string
    objectStoreKey: string
    operation?: string
    startedAt?: number
  }
}

const SYNC_BATCH_SIZE = 25
const FILE_ATTEMPTS = 5
const INDEXING_TIMEOUT_MS = 10 * 60_000

const storeRecordId = (knowledgeBaseId: string) =>
  `${DocumentType.GEMINI_KNOWLEDGE_STORE}_${knowledgeBaseId}`

export const findWorkspaceGeminiStore = (knowledgeBaseId: string) =>
  context
    .getWorkspaceDB()
    .tryGet<WorkspaceGeminiStore>(storeRecordId(knowledgeBaseId))

export const setWorkspaceFileFailure = async ({
  file,
  message,
}: {
  file: KnowledgeBaseFileDocument
  message?: string
}) => {
  const fileId = file._id
  if (!fileId) {
    return
  }
  await locks.doWithLock(
    {
      name: LockName.GEMINI_KNOWLEDGE_STORE_BUILD,
      type: LockType.AUTO_EXTEND,
      resource: context.getProdWorkspaceId(),
    },
    async () => {
      const db = context.getWorkspaceDB()
      const current = await db.tryGet<KnowledgeBaseFileDocument>(fileId)
      if (!current || current.objectStoreKey !== file.objectStoreKey) {
        return
      }
      const store = await findWorkspaceGeminiStore(file.knowledgeBaseId)
      if (message === undefined && !store?.failures?.[fileId]) {
        return
      }
      const failures = { ...store?.failures }
      if (message === undefined) {
        delete failures[fileId]
      } else {
        failures[fileId] = { objectStoreKey: file.objectStoreKey, message }
      }
      await db.put({
        _id: storeRecordId(file.knowledgeBaseId),
        files: [],
        ...store,
        failures,
      })
    }
  )
}

const loadFile = async (objectStoreKey: string): Promise<Buffer> => {
  const { stream } = await objectStore.getReadStream(
    ObjectStoreBuckets.APPS,
    objectStoreKey
  )
  const chunks: Uint8Array[] = []
  for await (const chunk of stream) {
    chunks.push(new Uint8Array(chunk))
  }
  return Buffer.concat(chunks)
}

export const listWorkspaceGeminiStores = async () => {
  const result = await context.getWorkspaceDB().allDocs<WorkspaceGeminiStore>({
    startkey: `${DocumentType.GEMINI_KNOWLEDGE_STORE}_`,
    endkey: `${DocumentType.GEMINI_KNOWLEDGE_STORE}_\ufff0`,
    include_docs: true,
  })
  return result.rows.flatMap(row =>
    row.doc && !row.doc._deleted ? [row.doc] : []
  )
}

export const invalidateActiveWorkspaceGeminiStore = async (
  knowledgeBaseId: string
): Promise<void> => {
  const workspaceId = context.getOrThrowWorkspaceId()
  await locks.doWithLock(
    {
      name: LockName.GEMINI_KNOWLEDGE_STORE_BUILD,
      type: LockType.AUTO_EXTEND,
      resource: dbCore.getProdWorkspaceID(workspaceId),
    },
    async () => {
      const db = context.getWorkspaceDB()
      const existing = await db.tryGet<WorkspaceGeminiStore>(
        storeRecordId(knowledgeBaseId)
      )
      if (!existing) {
        return
      }
      await db.remove(existing)
      await syncKeyVectorStores().catch(error => {
        console.error("Failed to refresh workspace Gemini store permissions", {
          storeId: existing.storeId,
          error,
        })
      })
      if (existing.storeId) {
        await deleteGeminiVectorStore(existing.storeId, {
          allowNotFound: false,
        }).catch(error => {
          console.error("Failed to delete reset workspace Gemini store", {
            storeId: existing.storeId,
            error,
          })
        })
      }
    }
  )
}

export const syncWorkspaceGeminiStore = async ({
  knowledgeBase,
}: {
  knowledgeBase: GeminiKnowledgeBase
}) => {
  const knowledgeBaseId = knowledgeBase._id
  if (!knowledgeBaseId) {
    throw new Error("Knowledge base id not set")
  }
  const workspaceId = context.getOrThrowWorkspaceId()
  const { result } = await locks.doWithLock(
    {
      name: LockName.GEMINI_KNOWLEDGE_STORE_BUILD,
      type: LockType.AUTO_EXTEND,
      resource: dbCore.getProdWorkspaceID(workspaceId),
    },
    async () => {
      const db = context.getWorkspaceDB()
      const id = storeRecordId(knowledgeBaseId)
      let store = await findWorkspaceGeminiStore(knowledgeBaseId)
      const documents = await listKnowledgeBaseFileDocuments(knowledgeBaseId)
      const versions = new Map(
        documents.map(file => [file._id, file.objectStoreKey])
      )
      const files = documents.filter(file => {
        const failure = file._id ? store?.failures?.[file._id] : undefined
        return (
          file._id &&
          file.objectStoreKey &&
          (failure?.objectStoreKey !== file.objectStoreKey ||
            failure.retryAt !== undefined)
        )
      })
      if (!store && !files.length) {
        return
      }

      const save = async (record: WorkspaceGeminiStore) => {
        const { rev } = await db.put(record)
        return { ...record, _rev: rev }
      }

      if (store?.failures) {
        const failed = Object.entries(store.failures)
        const current = failed.filter(
          ([fileId, failure]) => versions.get(fileId) === failure.objectStoreKey
        )
        if (current.length !== failed.length) {
          store = await save({
            ...store,
            failures: Object.fromEntries(current),
          })
        }
      }
      if (!store?.storeId && !files.length) {
        return
      }

      // An interrupted upload without an operation ID may have reached Gemini.
      // Replace that store because its contents can no longer be accounted for.
      if (!store?.storeId || (store.upload && !store.upload.operation)) {
        const previous = store
        const storeId = await createGeminiFileStore(
          `${knowledgeBase.name} (${workspaceId})`
        )
        store = await save({
          _id: id,
          _rev: previous?._rev,
          storeId,
          files: [],
          failures: previous?.failures,
        })
        if (previous?.storeId) {
          await deleteGeminiVectorStore(previous.storeId)
        }
      }
      const storeId = store.storeId
      if (!storeId) {
        throw new Error("Workspace Gemini store ID is missing")
      }
      await syncKeyVectorStores()

      const recordFailure = ({
        record,
        fileId,
        objectStoreKey,
        error,
      }: {
        record: WorkspaceGeminiStore
        fileId: string
        objectStoreKey: string
        error: unknown
      }) => {
        const previous = record.failures?.[fileId]
        const attempts =
          (previous?.objectStoreKey === objectStoreKey
            ? (previous.attempts ?? 0)
            : 0) + 1
        return save({
          ...record,
          failures: {
            ...record.failures,
            [fileId]: {
              objectStoreKey,
              message:
                error instanceof Error
                  ? error.message
                  : "Failed to ingest knowledge file",
              attempts,
              retryAt:
                attempts < FILE_ATTEMPTS
                  ? Date.now() + 10_000 * 2 ** (attempts - 1)
                  : undefined,
            },
          },
        })
      }

      const completeUpload = async (record: WorkspaceGeminiStore) => {
        const upload = record.upload
        if (!upload?.operation) {
          return record
        }
        const { fileId, objectStoreKey, operation } = upload
        let sourceId: string | undefined
        try {
          sourceId = await resolveGeminiDocument(operation)
          if (
            !sourceId &&
            upload.startedAt &&
            Date.now() - upload.startedAt >= INDEXING_TIMEOUT_MS
          ) {
            throw new GeminiIndexingFailedError(
              "Gemini document indexing timed out"
            )
          }
        } catch (error) {
          if (!(error instanceof GeminiIndexingFailedError)) {
            throw error
          }
          return recordFailure({
            record: { ...record, upload: { fileId, objectStoreKey } },
            fileId,
            objectStoreKey,
            error,
          })
        }
        if (!sourceId) {
          return record
        }
        const failures = { ...record.failures }
        delete failures[fileId]
        const completed = await save({
          ...record,
          failures,
          upload: undefined,
          files: [
            ...record.files,
            {
              fileId,
              objectStoreKey,
              sourceId,
              processedAt: new Date().toISOString(),
            },
          ],
        })
        events.ai.ragFileProcessed({
          knowledgeBaseId,
          fileId,
          sourceType: files.find(file => file._id === fileId)?.source?.type,
          processor: knowledgeBase.type,
        })
        return completed
      }
      store = await completeUpload(store)
      if (store.upload) {
        return store.upload.operation ? 5_000 : 0
      }

      let remaining = SYNC_BATCH_SIZE
      const desired = new Map(
        files.map(file => [file._id, file.objectStoreKey])
      )
      for (const indexed of store.files) {
        if (desired.get(indexed.fileId) === indexed.objectStoreKey) {
          continue
        }
        if (remaining-- === 0) {
          return 0
        }
        const document = await resolveGeminiDocument(indexed.sourceId)
        if (!document) {
          throw new Error("Gemini is still indexing an obsolete document")
        }
        await deleteWorkspaceGeminiDocument({
          storeId,
          document,
        })
        store = await save({
          ...store,
          files: store.files.filter(file => file.fileId !== indexed.fileId),
        })
      }

      const indexedIds = new Set(store.files.map(file => file.fileId))
      let nextRetry = Infinity
      for (const file of files) {
        const fileId = file._id!
        if (indexedIds.has(fileId)) {
          continue
        }
        const objectStoreKey = file.objectStoreKey
        const failure = store.failures?.[fileId]
        if (
          failure?.objectStoreKey === objectStoreKey &&
          failure.retryAt &&
          failure.retryAt > Date.now()
        ) {
          nextRetry = Math.min(nextRetry, failure.retryAt)
          continue
        }
        if (remaining-- === 0) {
          return 0
        }

        await throwIfGeminiIngestionCoolingDown()
        let prepared: ReturnType<
          typeof prepareTabularKnowledgeFileForRagIngestion
        >
        try {
          prepared = prepareTabularKnowledgeFileForRagIngestion({
            filename: file.filename,
            mimetype: file.mimetype,
            buffer: await loadFile(objectStoreKey),
          })
        } catch (error) {
          store = await recordFailure({
            record: store,
            fileId,
            objectStoreKey,
            error,
          })
          nextRetry = Math.min(
            nextRetry,
            store.failures?.[fileId]?.retryAt ?? Infinity
          )
          continue
        }

        const uploading = await save({
          ...store,
          upload: { fileId, objectStoreKey },
        })
        let operation: string
        try {
          const ingested = await ingestGeminiFile({
            vectorStoreId: storeId,
            ...prepared,
          })
          operation = ingested.fileId
        } catch (error) {
          if (error instanceof GeminiRateLimitError) {
            await save({ ...uploading, upload: undefined })
            await extendGeminiIngestionCooldown({ retryAt: error.retryAt })
            throw error
          }
          if (
            error instanceof HTTPError &&
            (error.status === 403 || error.status === 404)
          ) {
            await save({ ...uploading, upload: undefined })
            throw error
          }
          const rejected =
            error instanceof HTTPError &&
            error.status >= 400 &&
            error.status < 500
          store = await recordFailure({
            record: rejected ? { ...uploading, upload: undefined } : uploading,
            fileId,
            objectStoreKey,
            error,
          })
          if (!rejected) {
            return 0
          }
          nextRetry = Math.min(
            nextRetry,
            store.failures?.[fileId]?.retryAt ?? Infinity
          )
          continue
        }
        store = await save({
          ...uploading,
          upload: {
            fileId,
            objectStoreKey,
            operation,
            startedAt: Date.now(),
          },
        })
        store = await completeUpload(store)
        if (store.upload) {
          return store.upload.operation ? 5_000 : 0
        }
      }
      return Number.isFinite(nextRetry)
        ? Math.max(0, nextRetry - Date.now())
        : undefined
    }
  )
  return result
}

export const reconcileWorkspaceGeminiStores = async ({
  knowledgeBases,
}: {
  knowledgeBases: KnowledgeBase[]
}): Promise<void> => {
  const ids = new Set(
    knowledgeBases.flatMap(base => (base._id ? [base._id] : []))
  )
  for (const store of await listWorkspaceGeminiStores()) {
    if (store._id) {
      ids.add(store._id.slice(`${DocumentType.GEMINI_KNOWLEDGE_STORE}_`.length))
    }
  }
  for (const id of ids) {
    await enqueueWorkspaceGeminiSync({ knowledgeBaseId: id })
  }
}
