import {
  context,
  db,
  docIds,
  events,
  HTTPError,
  locks,
  objectStore,
} from "@budibase/backend-core"
import {
  DocumentType,
  KnowledgeBase,
  KnowledgeBaseFile,
  KnowledgeBaseFileDocument,
  KnowledgeBaseFileSource,
  KnowledgeBaseFileStatus,
  LockName,
  LockType,
  RequiredKeys,
  ToDocCreateMetadata,
  WithRequired,
} from "@budibase/types"
import { enqueueWorkspaceGeminiSync } from "../rag/ragQueue"
import {
  findWorkspaceGeminiStore,
  type WorkspaceGeminiStore,
} from "./workspaceStore"
import { ObjectStoreBuckets } from "../../../../constants"

interface CreateKnowledgeBaseFileOptions {
  id: string
  knowledgeBaseId: string
  source?: KnowledgeBaseFileSource
  filename: string
  mimetype?: string
  size?: number
  uploadedBy: string
  objectStoreKey: string
}

export const createKnowledgeBaseFile = async (
  options: CreateKnowledgeBaseFileOptions
): Promise<WithRequired<KnowledgeBaseFile, "_id">> => {
  const db = context.getWorkspaceDB()
  const {
    id,
    knowledgeBaseId,
    source,
    filename,
    mimetype,
    size,
    uploadedBy,
    objectStoreKey,
  } = options
  const _id = id || docIds.generateKnowledgeBaseFileID(knowledgeBaseId)
  if (!docIds.isKnowledgeBaseFileID(_id)) {
    throw new Error(`Id ${_id} is not valid for a knowledge base file`)
  }

  const doc: RequiredKeys<ToDocCreateMetadata<KnowledgeBaseFileDocument>> = {
    _id,
    knowledgeBaseId,
    source,
    filename,
    mimetype,
    size,
    objectStoreKey,
    uploadedBy,
  }

  const { rev } = await db.put(doc)
  return {
    ...doc,
    _rev: rev,
    status: KnowledgeBaseFileStatus.PROCESSING,
  }
}

const fileWithIngestionState = ({
  file,
  store,
  indexed,
}: {
  file: KnowledgeBaseFileDocument
  store?: WorkspaceGeminiStore
  indexed?: WorkspaceGeminiStore["files"][number]
}): KnowledgeBaseFile => {
  const failed = file._id ? store?.failures?.[file._id] : undefined
  const matchingFailure =
    failed?.objectStoreKey === file.objectStoreKey &&
    failed.retryAt === undefined
      ? failed
      : undefined
  const ready =
    indexed?.objectStoreKey === file.objectStoreKey ? indexed : undefined
  let status = KnowledgeBaseFileStatus.PROCESSING
  if (matchingFailure) {
    status = KnowledgeBaseFileStatus.FAILED
  } else if (ready) {
    status = KnowledgeBaseFileStatus.READY
  }
  return {
    ...file,
    status,
    ragSourceId: ready?.sourceId,
    processedAt: ready?.processedAt,
    errorMessage: matchingFailure?.message,
  }
}

export const getKnowledgeBaseFileOrThrow = async (fileId: string) => {
  const db = context.getWorkspaceDB()
  const file = await db.tryGet<KnowledgeBaseFileDocument>(fileId)
  if (!file || file._deleted) {
    throw new HTTPError("Knowledge base file not found", 404)
  }
  const store = await findWorkspaceGeminiStore(file.knowledgeBaseId)
  return fileWithIngestionState({
    file,
    store,
    indexed: store?.files.find(
      indexed =>
        indexed.fileId === fileId &&
        indexed.objectStoreKey === file.objectStoreKey
    ),
  })
}

export const listKnowledgeBaseFileDocuments = async (
  knowledgeBaseId: string
): Promise<KnowledgeBaseFileDocument[]> => {
  const db = context.getWorkspaceDB()
  const response = await db.allDocs<KnowledgeBaseFileDocument>(
    docIds.getDocParams(DocumentType.KNOWLEDGE_BASE_FILE, knowledgeBaseId, {
      include_docs: true,
    })
  )
  return response.rows
    .map(row => row.doc)
    .filter(file => !!file)
    .filter(file => !file._deleted)
    .sort((a, b) => {
      const timeA = a.createdAt ? new Date(a.createdAt).getTime() : 0
      const timeB = b.createdAt ? new Date(b.createdAt).getTime() : 0
      return timeB - timeA
    })
}

export const listKnowledgeBaseFiles = async (knowledgeBaseId: string) => {
  const [files, store] = await Promise.all([
    listKnowledgeBaseFileDocuments(knowledgeBaseId),
    findWorkspaceGeminiStore(knowledgeBaseId),
  ])
  const indexed = new Map(
    store?.files.map(file => [
      JSON.stringify([file.fileId, file.objectStoreKey]),
      file,
    ])
  )
  return files.map(file =>
    fileWithIngestionState({
      file,
      store,
      indexed: indexed.get(JSON.stringify([file._id, file.objectStoreKey])),
    })
  )
}

export const removeKnowledgeBaseFile = async (
  _knowledgeBase: KnowledgeBase,
  file: KnowledgeBaseFileDocument
) => {
  const workspaceId = context.getOrThrowWorkspaceId()
  await locks.doWithLock(
    {
      name: LockName.GEMINI_KNOWLEDGE_STORE_BUILD,
      type: LockType.AUTO_EXTEND,
      resource: db.getProdWorkspaceID(workspaceId),
    },
    async () => {
      let isFileReferencedInOtherWorkspace = false

      try {
        const otherWorkspaceId = db.isProdWorkspaceID(workspaceId)
          ? db.getDevWorkspaceID(workspaceId)
          : db.getProdWorkspaceID(workspaceId)
        await context.doInWorkspaceContext(otherWorkspaceId, async () => {
          const otherFile = await context
            .getWorkspaceDB()
            .tryGet<KnowledgeBaseFileDocument>(file._id!)
          isFileReferencedInOtherWorkspace =
            otherFile?.objectStoreKey === file.objectStoreKey
        })
      } catch (error: any) {
        if (error?.status !== 404) {
          throw error
        }
      }

      await context.getWorkspaceDB().remove(file)

      if (file.objectStoreKey && !isFileReferencedInOtherWorkspace) {
        try {
          await objectStore.deleteFile(
            ObjectStoreBuckets.APPS,
            file.objectStoreKey
          )
        } catch (error) {
          console.log(
            "Failed to delete knowledge base file from object store",
            error
          )
        }
      }

      events.ai.ragFileDeleted({
        knowledgeBaseId: file.knowledgeBaseId,
        fileId: file._id!,
        sourceType: file.source?.type,
      })
    }
  )
  await enqueueWorkspaceGeminiSync({ knowledgeBaseId: file.knowledgeBaseId })
}
