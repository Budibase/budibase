import { randomUUID } from "crypto"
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
  registerGeminiFileStore,
  type GeminiDocumentScope,
  type GeminiSearchScope,
  GeminiIndexingFailedError,
  resolveGeminiDocument,
  findGeminiIndexedDocument,
  readGeminiIndexedDocument,
  hasGeminiDocumentScope,
  deleteWorkspaceGeminiDocument,
} from "./geminiFileStore"

interface FileVersion {
  fileId: string
  objectStoreKey: string
  scope: GeminiDocumentScope
}

interface IndexedFile extends FileVersion {
  indexedName: string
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
  upload?: FileVersion & {
    indexedName: string
    operation?: string
    startedAt?: number
  }
}

const SYNC_BATCH_SIZE = 25
const FILE_ATTEMPTS = 5
const INDEXING_TIMEOUT_MS = 10 * 60_000

const storeRecordId = (knowledgeBaseId: string) =>
  `${DocumentType.GEMINI_KNOWLEDGE_STORE}_${knowledgeBaseId}`

const findSharedGeminiStore = (knowledgeBaseId: string) =>
  context
    .getDevWorkspaceDB()
    .tryGet<WorkspaceGeminiStore>(storeRecordId(knowledgeBaseId))

export const getGeminiSearchScope = (): GeminiSearchScope =>
  dbCore.isProdWorkspaceID(context.getOrThrowWorkspaceId()) ? "prod" : "dev"

const isVisible = (version: FileVersion, scope: GeminiSearchScope) =>
  version.scope === scope || version.scope === "shared"

const versionKey = ({ fileId, objectStoreKey, scope }: FileVersion) =>
  JSON.stringify([fileId, objectStoreKey, scope])

export const findWorkspaceGeminiStore = async (knowledgeBaseId: string) => {
  const store = await findSharedGeminiStore(knowledgeBaseId)
  if (!store) {
    return undefined
  }
  const scope = getGeminiSearchScope()
  const failures = Object.fromEntries(
    Object.entries(store.failures ?? {}).flatMap(([key, failure]) => {
      const [fileId, , failureScope]: [string, string, GeminiDocumentScope] =
        JSON.parse(key)
      return failureScope === scope || failureScope === "shared"
        ? [[fileId, failure]]
        : []
    })
  )
  return {
    ...store,
    files: store.files.filter(file => isVisible(file, scope)),
    failures,
  }
}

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
  const scope = getGeminiSearchScope()
  await locks.doWithLock(
    {
      name: LockName.GEMINI_KNOWLEDGE_STORE_BUILD,
      type: LockType.AUTO_EXTEND,
      resource: context.getProdWorkspaceId(),
    },
    async () => {
      const current = await context
        .getWorkspaceDB()
        .tryGet<KnowledgeBaseFileDocument>(fileId)
      if (!current || current.objectStoreKey !== file.objectStoreKey) {
        return
      }
      const store = await findSharedGeminiStore(file.knowledgeBaseId)
      const failures = { ...store?.failures }
      const key = versionKey({
        fileId,
        objectStoreKey: file.objectStoreKey,
        scope,
      })
      if (message === undefined) {
        delete failures[key]
        delete failures[
          versionKey({
            fileId,
            objectStoreKey: file.objectStoreKey,
            scope: "shared",
          })
        ]
      } else {
        failures[key] = { objectStoreKey: file.objectStoreKey, message }
      }
      await context.getDevWorkspaceDB().put({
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
  const result = await context
    .getDevWorkspaceDB()
    .allDocs<WorkspaceGeminiStore>({
      startkey: `${DocumentType.GEMINI_KNOWLEDGE_STORE}_`,
      endkey: `${DocumentType.GEMINI_KNOWLEDGE_STORE}_\ufff0`,
      include_docs: true,
    })
  return result.rows.flatMap(row =>
    row.doc && !row.doc._deleted ? [row.doc] : []
  )
}

const readWorkspaceKnowledge = async ({
  workspaceId,
  knowledgeBaseId,
}: {
  workspaceId: string
  knowledgeBaseId: string
}) =>
  context.doInWorkspaceContext(workspaceId, async () => {
    const db = context.getWorkspaceDB({ skip_setup: true })
    const knowledgeBase = (await db.exists())
      ? await db.tryGet<GeminiKnowledgeBase>(knowledgeBaseId)
      : undefined
    const files = knowledgeBase
      ? await listKnowledgeBaseFileDocuments(knowledgeBaseId)
      : []
    return { knowledgeBase, files }
  })

type DesiredVersion = FileVersion & {
  file: KnowledgeBaseFileDocument & { _id: string }
}

const getDesiredVersions = ({
  development,
  production,
}: {
  development: KnowledgeBaseFileDocument[]
  production: KnowledgeBaseFileDocument[]
}) => {
  const versions = new Map<string, DesiredVersion>()
  for (const { files, scope } of [
    { files: development, scope: "dev" },
    { files: production, scope: "prod" },
  ] satisfies Array<{
    files: KnowledgeBaseFileDocument[]
    scope: GeminiSearchScope
  }>) {
    for (const file of files) {
      if (!file._id || !file.objectStoreKey) {
        continue
      }
      const identity = JSON.stringify([file._id, file.objectStoreKey])
      const previous = versions.get(identity)
      versions.set(identity, {
        file: { ...file, _id: file._id },
        fileId: file._id,
        objectStoreKey: file.objectStoreKey,
        scope: previous ? "shared" : scope,
      })
    }
  }
  return [...versions.values()]
}

export const syncWorkspaceGeminiStore = async ({
  knowledgeBaseId,
}: {
  knowledgeBaseId: string
}) => {
  const prodId = context.getProdWorkspaceId()
  const { result } = await locks.doWithLock(
    {
      name: LockName.GEMINI_KNOWLEDGE_STORE_BUILD,
      type: LockType.AUTO_EXTEND,
      resource: prodId,
    },
    async () => {
      const db = context.getDevWorkspaceDB()
      const id = storeRecordId(knowledgeBaseId)
      let store = await findSharedGeminiStore(knowledgeBaseId)
      const [development, production] = await Promise.all([
        readWorkspaceKnowledge({
          workspaceId: dbCore.getDevWorkspaceID(prodId),
          knowledgeBaseId,
        }),
        readWorkspaceKnowledge({ workspaceId: prodId, knowledgeBaseId }),
      ])
      const knowledgeBase =
        development.knowledgeBase ?? production.knowledgeBase
      if (!knowledgeBase) {
        if (store) {
          if (store.storeId) {
            await deleteGeminiVectorStore(store.storeId)
          }
          await db.remove(store)
          await syncKeyVectorStores()
        }
        return
      }
      const files = getDesiredVersions({
        development: development.files,
        production: production.files,
      })
      const desired = new Map(files.map(file => [versionKey(file), file]))
      if (!store && !files.length) {
        return
      }

      const save = async (record: WorkspaceGeminiStore) => {
        const { rev } = await db.put(record)
        return { ...record, _rev: rev }
      }

      if (store?.failures) {
        const failed = Object.entries(store.failures)
        const current = failed.filter(([fileId]) => desired.has(fileId))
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

      if (!store?.storeId) {
        const previous = store
        const storeId = await createGeminiFileStore(knowledgeBase.name)
        try {
          await registerGeminiFileStore(storeId)
        } catch (error) {
          await deleteGeminiVectorStore(storeId).catch(cleanupError =>
            console.error(
              "Failed to clean up unregistered Gemini store",
              cleanupError
            )
          )
          throw error
        }
        store = await save({
          _id: id,
          _rev: previous?._rev,
          storeId,
          files: [],
          failures: previous?.failures,
        })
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
        if (!upload) {
          return record
        }
        const { fileId, objectStoreKey, scope, indexedName, operation } = upload
        const key = versionKey(upload)
        let sourceId: string
        try {
          const resource = operation
            ? await resolveGeminiDocument(operation)
            : undefined
          const document = operation
            ? resource &&
              (await readGeminiIndexedDocument({ storeId, document: resource }))
            : await findGeminiIndexedDocument({ storeId, indexedName })
          if (!document || document.state !== "STATE_ACTIVE") {
            if (document && document.state === "STATE_FAILED") {
              await deleteWorkspaceGeminiDocument({
                storeId,
                document: document.name,
              })
              throw new GeminiIndexingFailedError(
                "Gemini failed to index the uploaded document"
              )
            }
            if (
              upload.startedAt &&
              Date.now() - upload.startedAt >= INDEXING_TIMEOUT_MS
            ) {
              // Keep the journal intact when the final state is unknown.
              throw new Error("Gemini upload outcome is still unknown")
            }
            return record
          }
          sourceId = document.name
          if (!hasGeminiDocumentScope({ document, scope })) {
            await deleteWorkspaceGeminiDocument({ storeId, document: sourceId })
            throw new GeminiIndexingFailedError(
              "Gemini indexed the document with incorrect visibility"
            )
          }
        } catch (error) {
          if (!(error instanceof GeminiIndexingFailedError)) {
            throw error
          }
          return recordFailure({
            record: { ...record, upload: undefined },
            fileId: key,
            objectStoreKey,
            error,
          })
        }
        const failures = { ...record.failures }
        delete failures[key]
        const completed = await save({
          ...record,
          failures,
          upload: undefined,
          files: [
            ...record.files,
            {
              fileId,
              objectStoreKey,
              scope,
              indexedName,
              sourceId,
              processedAt: new Date().toISOString(),
            },
          ],
        })
        events.ai.ragFileProcessed({
          knowledgeBaseId,
          fileId,
          sourceType: desired.get(key)?.file.source?.type,
          processor: knowledgeBase.type,
        })
        return completed
      }
      store = await completeUpload(store)
      if (store.upload) {
        return 5_000
      }

      let remaining = SYNC_BATCH_SIZE
      const indexedIds = new Set(store.files.map(versionKey))
      const removeObsolete = async (record: WorkspaceGeminiStore) => {
        for (const indexed of record.files) {
          if (desired.has(versionKey(indexed))) {
            continue
          }
          const replacementsReady = files.every(
            file =>
              file.fileId !== indexed.fileId || indexedIds.has(versionKey(file))
          )
          if (!replacementsReady) {
            continue
          }
          if (remaining === 0) {
            return { record, incomplete: true }
          }
          remaining--
          await deleteWorkspaceGeminiDocument({
            storeId,
            document: indexed.sourceId,
          })
          record = await save({
            ...record,
            files: record.files.filter(
              file => file.sourceId !== indexed.sourceId
            ),
          })
        }
        return { record, incomplete: false }
      }
      const initialCleanup = await removeObsolete(store)
      store = initialCleanup.record
      if (initialCleanup.incomplete) {
        return 0
      }

      let nextRetry = Infinity
      for (const version of files) {
        const { fileId, objectStoreKey, scope, file } = version
        const key = versionKey(version)
        if (indexedIds.has(key)) {
          continue
        }
        const failure = store.failures?.[key]
        if (failure && failure.retryAt === undefined) {
          continue
        }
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
            fileId: key,
            objectStoreKey,
            error,
          })
          nextRetry = Math.min(
            nextRetry,
            store.failures?.[key]?.retryAt ?? Infinity
          )
          continue
        }

        const indexedName = `${randomUUID()}-${prepared.filename}`
        const uploading = await save({
          ...store,
          upload: {
            fileId,
            objectStoreKey,
            scope,
            indexedName,
            startedAt: Date.now(),
          },
        })
        let operation: string
        try {
          const ingested = await ingestGeminiFile({
            vectorStoreId: storeId,
            ...prepared,
            filename: indexedName,
            scope,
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
            fileId: key,
            objectStoreKey,
            error,
          })
          if (!rejected) {
            return 0
          }
          nextRetry = Math.min(
            nextRetry,
            store.failures?.[key]?.retryAt ?? Infinity
          )
          continue
        }
        store = await save({
          ...uploading,
          upload: {
            fileId,
            objectStoreKey,
            scope,
            indexedName,
            operation,
            startedAt: Date.now(),
          },
        })
        store = await completeUpload(store)
        if (store.upload) {
          return 5_000
        }
        if (store.files.some(file => versionKey(file) === key)) {
          indexedIds.add(key)
        }
      }
      const finalCleanup = await removeObsolete(store)
      if (finalCleanup.incomplete) {
        return 0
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
