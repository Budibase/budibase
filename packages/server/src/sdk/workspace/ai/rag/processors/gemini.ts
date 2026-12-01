import { RagProcessor, RagSearchResult } from "."
import {
  generateGeminiFileStoreAnswer,
  type GeminiSearchScope,
} from "../../knowledgeBase/geminiFileStore"

export class GeminiRagProcessor implements RagProcessor {
  constructor({
    storeId,
    scope,
  }: {
    storeId: string
    scope: GeminiSearchScope
  }) {
    this.storeId = storeId
    this.scope = scope
  }

  private storeId: string
  private scope: GeminiSearchScope

  async search(question: string): Promise<RagSearchResult> {
    const response = await generateGeminiFileStoreAnswer({
      vectorStoreId: this.storeId,
      query: question,
      scope: this.scope,
    })

    const chunks = (response.candidates || []).flatMap(candidate =>
      (candidate.groundingMetadata?.groundingChunks || []).flatMap(chunk => {
        const text = chunk.retrievedContext?.text?.trim()
        if (!text) {
          return []
        }
        return [
          {
            source: chunk.retrievedContext?.uri || undefined,
            chunkText: text,
            preserveIfSourceUnmatched: true,
          },
        ]
      })
    )
    const answer = (response.candidates || [])
      .flatMap(candidate => candidate.content?.parts || [])
      .map(part => part.text || "")
      .join("")
      .trim()

    return {
      chunks,
      answer:
        answer &&
        (chunks.length > 0 || response.usageMetadata?.toolUsePromptTokenCount)
          ? answer
          : undefined,
    }
  }
}
