import type { KnowledgeBase } from "@budibase/types"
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

export const completeWorkspaceKnowledgePublish = async (): Promise<void> => {
  await completeWorkspaceGeminiPublish()
}
