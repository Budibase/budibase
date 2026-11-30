import {
  AgentKnowledgeSourceType,
  KnowledgeBaseFileSourceType,
  type Agent,
  type KnowledgeBase,
} from "@budibase/types"
import { fetch as fetchAgents } from "../agents/crud"
import { fetch as fetchKnowledgeBases } from "./crud"
import { listKnowledgeBaseFiles, removeKnowledgeBaseFile } from "./files"
import {
  beginWorkspaceGeminiPublish,
  completeWorkspaceGeminiPublish,
  reconcileWorkspaceGeminiStores,
} from "./workspaceStore"

export const beginWorkspaceKnowledgePublish = async (): Promise<void> => {
  await beginWorkspaceGeminiPublish()
}

export const reconcileWorkspaceKnowledge = async (options: {
  knowledgeBases: KnowledgeBase[]
  includeProcessingFiles?: boolean
}): Promise<void> => {
  await reconcileWorkspaceGeminiStores(options)
}

export const removeDisconnectedSharePointFiles = async ({
  agents,
  knowledgeBases,
}: {
  agents: Agent[]
  knowledgeBases: KnowledgeBase[]
}): Promise<void> => {
  const activeSiteIdsByKnowledgeBase = new Map<string, Set<string>>()
  for (const agent of agents) {
    for (const operation of agent.operations || []) {
      const siteIds = (operation.knowledgeSources || [])
        .filter(source => source.type === AgentKnowledgeSourceType.SHAREPOINT)
        .map(source => source.config.site.id)
      for (const knowledgeBaseId of operation.knowledgeBases || []) {
        const activeSiteIds =
          activeSiteIdsByKnowledgeBase.get(knowledgeBaseId) || new Set<string>()
        siteIds.forEach(siteId => activeSiteIds.add(siteId))
        activeSiteIdsByKnowledgeBase.set(knowledgeBaseId, activeSiteIds)
      }
    }
  }

  for (const knowledgeBase of knowledgeBases) {
    const knowledgeBaseId = knowledgeBase._id
    if (!knowledgeBaseId) {
      continue
    }
    const activeSiteIds =
      activeSiteIdsByKnowledgeBase.get(knowledgeBaseId) || new Set<string>()
    const files = await listKnowledgeBaseFiles(knowledgeBaseId)
    for (const file of files) {
      if (
        (file.source?.type === KnowledgeBaseFileSourceType.SHAREPOINT_SITE ||
          file.source?.type === KnowledgeBaseFileSourceType.SHAREPOINT_LIST) &&
        !activeSiteIds.has(file.source.siteId)
      ) {
        await removeKnowledgeBaseFile(knowledgeBase, file)
      }
    }
  }
}

export const finishWorkspaceKnowledgePublish = async (): Promise<void> => {
  const knowledgeBases = await fetchKnowledgeBases()
  await removeDisconnectedSharePointFiles({
    agents: await fetchAgents(),
    knowledgeBases,
  })
  await reconcileWorkspaceKnowledge({
    knowledgeBases,
    includeProcessingFiles: true,
  })
  await completeWorkspaceGeminiPublish()
}
