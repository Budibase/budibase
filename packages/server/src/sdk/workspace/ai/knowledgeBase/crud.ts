import { context, docIds, HTTPError } from "@budibase/backend-core"
import {
  CreateKnowledgeBaseRequest,
  DocumentType,
  GeminiKnowledgeBase,
  KnowledgeBase,
  UpdateKnowledgeBaseRequest,
} from "@budibase/types"
import { invalidateActiveWorkspaceGeminiStore } from "./workspaceStore"

const normalizeKnowledgeBaseName = (name: string | undefined) =>
  name?.trim().toLowerCase() || ""

export async function fetch(): Promise<KnowledgeBase[]> {
  const db = context.getWorkspaceDB()
  const result = await db.allDocs<KnowledgeBase>(
    docIds.getDocParams(DocumentType.KNOWLEDGE_BASE, undefined, {
      include_docs: true,
    })
  )

  return result.rows
    .map(row => row.doc)
    .filter((doc): doc is KnowledgeBase => !!doc)
}

export async function find(id: string): Promise<KnowledgeBase | undefined> {
  const db = context.getWorkspaceDB()
  const result = await db.tryGet<KnowledgeBase>(id)
  if (!result || result._deleted) {
    return undefined
  }
  return result
}

const ensureUniqueName = async (
  name: string,
  currentId?: string
): Promise<void> => {
  const knowledgeBases = await fetch()
  const normalizedName = normalizeKnowledgeBaseName(name)
  const duplicate = knowledgeBases.find(
    knowledgeBase =>
      knowledgeBase._id !== currentId &&
      normalizeKnowledgeBaseName(knowledgeBase.name) === normalizedName
  )

  if (duplicate) {
    throw new HTTPError("Knowledge base name already exists", 400)
  }
}

export async function create(
  config: CreateKnowledgeBaseRequest
): Promise<KnowledgeBase> {
  await ensureUniqueName(config.name)
  const doc: GeminiKnowledgeBase = {
    _id: docIds.generateKnowledgeBaseID(),
    name: config.name.trim(),
    type: config.type,
    config: {},
  }
  const { rev } = await context.getWorkspaceDB().put(doc)
  return { ...doc, _rev: rev }
}

export async function update(
  config: UpdateKnowledgeBaseRequest
): Promise<KnowledgeBase> {
  if (!config._id || !config._rev) {
    throw new HTTPError("id and rev required", 400)
  }

  const db = context.getWorkspaceDB()
  const existing = await db.tryGet<KnowledgeBase>(config._id)
  if (!existing) {
    throw new HTTPError("Knowledge base not found", 404)
  }

  if (config.type !== existing.type) {
    throw new HTTPError("Knowledge base type cannot be changed", 400)
  }
  const updated: KnowledgeBase = {
    ...existing,
    ...config,
    config: existing.config,
  }
  await ensureUniqueName(updated.name, updated._id)
  updated.name = updated.name.trim()

  const { rev } = await db.put(updated)
  updated._rev = rev

  return updated
}

export async function remove(id: string) {
  const db = context.getWorkspaceDB()

  const existing = await db.get<KnowledgeBase>(id)
  await db.remove(existing)
  await invalidateActiveWorkspaceGeminiStore(id)
}
