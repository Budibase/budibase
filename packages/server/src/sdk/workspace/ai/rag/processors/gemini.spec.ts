const mockGenerateGeminiFileStoreAnswer = jest.fn()

jest.mock("../../knowledgeBase/geminiFileStore", () => ({
  generateGeminiFileStoreAnswer: (...args: any[]) =>
    mockGenerateGeminiFileStoreAnswer(...args),
}))

import { GeminiRagProcessor } from "./gemini"

describe("GeminiRagProcessor", () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it("returns the Gemini answer when File Search ran without grounding metadata", async () => {
    mockGenerateGeminiFileStoreAnswer.mockResolvedValue({
      candidates: [
        {
          content: {
            parts: [
              { text: "The Cooldown period starts in " },
              { text: "November 2026." },
            ],
          },
        },
      ],
      usageMetadata: { toolUsePromptTokenCount: 1851 },
    })

    const result = await new GeminiRagProcessor({
      storeId: "store_1",
      scope: "prod",
    }).search("When does the Cooldown period start?")

    expect(result).toEqual({
      answer: "The Cooldown period starts in November 2026.",
      chunks: [],
    })
  })

  it("returns grounded passages without inventing a source for a generated filename", async () => {
    mockGenerateGeminiFileStoreAnswer.mockResolvedValue({
      candidates: [
        {
          content: { parts: [{ text: "The period starts in November." }] },
          groundingMetadata: {
            groundingChunks: [
              {
                retrievedContext: {
                  title: "3e1d7203e1314528b9813e00f6c8114b.txt",
                  text: "November: agree priorities.",
                },
              },
            ],
          },
        },
      ],
    })

    const result = await new GeminiRagProcessor({
      storeId: "store_1",
      scope: "prod",
    }).search("When does the period start?")

    expect(result).toEqual({
      answer: "The period starts in November.",
      chunks: [
        {
          source: undefined,
          chunkText: "November: agree priorities.",
          preserveIfSourceUnmatched: true,
        },
      ],
    })
  })

  it("does not use an unsupported answer when File Search was not used", async () => {
    mockGenerateGeminiFileStoreAnswer.mockResolvedValue({
      candidates: [{ content: { parts: [{ text: "An ungrounded answer" }] } }],
      usageMetadata: { toolUsePromptTokenCount: 0 },
    })

    const result = await new GeminiRagProcessor({
      storeId: "store_1",
      scope: "prod",
    }).search("What is the policy?")

    expect(result).toEqual({ chunks: [], answer: undefined })
  })
})
