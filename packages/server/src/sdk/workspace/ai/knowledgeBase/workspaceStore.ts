import {
  context,
  db as dbCore,
  events,
  locks,
  objectStore,
} from "@budibase/backend-core"
import {
  DocumentType,
  Document,
  GeminiKnowledgeBase,
  KnowledgeBase,
  KnowledgeBaseFileStatus,
  LockName,
  LockType,
} from "@budibase/types"
import { ObjectStoreBuckets } from "../../../../constants"
import {
  GeminiRateLimitError,
  throwIfGeminiIngestionCoolingDown,
} from "../rag/geminiRateLimit"
import { enqueueWorkspaceGeminiSync } from "../rag/ragQueue"
import { syncKeyVectorStores } from "../configs/litellm"
import { prepareTabularKnowledgeFileForRagIngestion } from "../rag/processors/tabularText"
import { listKnowledgeBaseFiles, updateKnowledgeBaseFile } from "./files"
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
}

export interface WorkspaceGeminiStore extends Document {
  storeId: string
  files: IndexedFile[]
  upload?: { fileId: string; objectStoreKey: string; operation?: string }
}

const storeRecordId = (knowledgeBaseId: string) =>
  `${DocumentType.GEMINI_KNOWLEDGE_STORE}_${knowledgeBaseId}`

export const findWorkspaceGeminiStore = (knowledgeBaseId: string) =>
  context
    .getWorkspaceDB()
    .tryGet<WorkspaceGeminiStore>(storeRecordId(knowledgeBaseId))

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
      await deleteGeminiVectorStore(existing.storeId, {
        allowNotFound: false,
      }).catch(error => {
        console.error("Failed to delete reset workspace Gemini store", {
          storeId: existing.storeId,
          error,
        })
      })
    }
  )
}

export const syncWorkspaceGeminiStore = async ({
  knowledgeBase,
  targetFileId,
}: {
  knowledgeBase: GeminiKnowledgeBase
  targetFileId?: string
}): Promise<void> => {
  const knowledgeBaseId = knowledgeBase._id
  if (!knowledgeBaseId) {
    throw new Error("Knowledge base id not set")
  }
  const workspaceId = context.getOrThrowWorkspaceId()
  await locks.doWithLock(
    {
      name: LockName.GEMINI_KNOWLEDGE_STORE_BUILD,
      type: LockType.AUTO_EXTEND,
      resource: dbCore.getProdWorkspaceID(workspaceId),
    },
    async () => {
      const db = context.getWorkspaceDB()
      const id = storeRecordId(knowledgeBaseId)
      const files = (await listKnowledgeBaseFiles(knowledgeBaseId)).filter(
        file =>
          file._id &&
          file.objectStoreKey &&
          file.status !== KnowledgeBaseFileStatus.FAILED
      )
      let store = await findWorkspaceGeminiStore(knowledgeBaseId)
      if (!store && !files.length) {
        return
      }

      const save = async (record: WorkspaceGeminiStore) => {
        const { rev } = await db.put(record)
        return { ...record, _rev: rev }
      }

      // An interrupted upload without an operation ID may have reached Gemini.
      // Replace that store because its contents can no longer be accounted for.
      if (!store || (store.upload && !store.upload.operation)) {
        const previous = store
        const storeId = await createGeminiFileStore(
          `${knowledgeBase.name} (${workspaceId})`
        )
        store = await save({
          _id: id,
          _rev: previous?._rev,
          storeId,
          files: [],
        })
        if (previous) {
          await deleteGeminiVectorStore(previous.storeId)
        }
      }
      await syncKeyVectorStores()

      const completeUpload = async (record: WorkspaceGeminiStore) => {
        const upload = record.upload
        if (!upload?.operation) {
          return record
        }
        const { fileId, objectStoreKey, operation } = upload
        const sourceId = await resolveGeminiDocument(operation).catch(
          async error => {
            if (error instanceof GeminiIndexingFailedError) {
              await save({ ...record, upload: { fileId, objectStoreKey } })
            }
            throw error
          }
        )
        if (!sourceId) {
          throw new Error("Gemini is still indexing the document")
        }
        return save({
          ...record,
          upload: undefined,
          files: [...record.files, { fileId, objectStoreKey, sourceId }],
        })
      }
      store = await completeUpload(store)

      const desired = new Map(
        files.map(file => [file._id, file.objectStoreKey])
      )
      for (const indexed of store.files) {
        if (desired.get(indexed.fileId) === indexed.objectStoreKey) {
          continue
        }
        const document = await resolveGeminiDocument(indexed.sourceId)
        if (!document) {
          throw new Error("Gemini is still indexing an obsolete document")
        }
        await deleteWorkspaceGeminiDocument({
          storeId: store.storeId,
          document,
        })
        store = await save({
          ...store,
          files: store.files.filter(file => file.fileId !== indexed.fileId),
        })
      }

      const uploads = targetFileId
        ? files.filter(file => file._id === targetFileId)
        : files
      for (const file of uploads) {
        const fileId = file._id!
        if (!store.files.some(indexed => indexed.fileId === fileId)) {
          const objectStoreKey = file.objectStoreKey
          const prepared = prepareTabularKnowledgeFileForRagIngestion({
            filename: file.filename,
            mimetype: file.mimetype,
            buffer: await loadFile(objectStoreKey),
          })
          await throwIfGeminiIngestionCoolingDown()
          store = await save({ ...store, upload: { fileId, objectStoreKey } })
          const { fileId: operation } = await ingestGeminiFile({
            vectorStoreId: store.storeId,
            ...prepared,
          }).catch(async error => {
            if (error instanceof GeminiRateLimitError) {
              store = await save({ ...store!, upload: undefined })
            }
            throw error
          })
          store = await save({
            ...store,
            upload: { fileId, objectStoreKey, operation },
          })
          store = await completeUpload(store)
        }
        if (file.status === KnowledgeBaseFileStatus.PROCESSING) {
          await updateKnowledgeBaseFile({
            ...file,
            status: KnowledgeBaseFileStatus.READY,
            processedAt: new Date().toISOString(),
            errorMessage: undefined,
          })
          events.ai.ragFileProcessed({
            knowledgeBaseId,
            fileId,
            sourceType: file.source?.type,
            processor: knowledgeBase.type,
          })
        }
      }
    }
  )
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
