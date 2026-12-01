export interface RetrievedContextChunk {
  source?: string
  chunkText: string
  preserveIfSourceUnmatched?: boolean
}

export interface RagSearchResult {
  chunks: RetrievedContextChunk[]
  answer?: string
}

export interface RagProcessor {
  search(question: string): Promise<RagSearchResult>
}
