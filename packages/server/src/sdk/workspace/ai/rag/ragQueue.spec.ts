import { syncWorkspaceGeminiStore } from "../knowledgeBase/workspaceStore"
import { GeminiRateLimitError } from "./geminiRateLimit"
import { getQueue, init, type RagIngestionJob } from "./ragQueue"

jest.mock("../knowledgeBase/workspaceStore", () => ({
  syncWorkspaceGeminiStore: jest.fn(),
}))

const mockProcess = jest.fn<
  Promise<void>,
  [number, (job: { data: RagIngestionJob }) => Promise<void>]
>()

jest.mock("@budibase/backend-core", () => {
  const actual = jest.requireActual<typeof import("@budibase/backend-core")>(
    "@budibase/backend-core"
  )
  return {
    ...actual,
    queue: {
      ...actual.queue,
      BudibaseQueue: jest.fn().mockImplementation(() => ({
        process: mockProcess,
        add: jest.fn(),
      })),
    },
  }
})

describe("knowledge store reconciliation queue", () => {
  const data: RagIngestionJob = {
    workspaceId: "app_dev_test",
    knowledgeBaseId: "kb-1",
  }
  let processJob: (job: { data: RagIngestionJob }) => Promise<unknown>

  beforeAll(async () => {
    await init()
    processJob = mockProcess.mock.calls[0][1]
  })

  beforeEach(() => {
    jest.clearAllMocks()
  })

  it.each([0, 5_000])(
    "queues another reconciliation after a %i ms delay",
    async delay => {
      const add = jest.spyOn(getQueue(), "add").mockResolvedValue(null!)
      jest.mocked(syncWorkspaceGeminiStore).mockResolvedValueOnce(delay)
      await processJob({ data })
      expect(add).toHaveBeenCalledWith(data, delay ? { delay } : undefined)
      add.mockRestore()
    }
  )

  it("defers a provider cooldown without treating it as a job failure", async () => {
    const add = jest.spyOn(getQueue(), "add").mockResolvedValue(null!)
    const clock = jest.spyOn(Date, "now").mockReturnValue(100_000)
    try {
      jest
        .mocked(syncWorkspaceGeminiStore)
        .mockRejectedValueOnce(new GeminiRateLimitError({ retryAt: 160_000 }))
      await processJob({ data })
      expect(add).toHaveBeenCalledWith(data, { delay: 60_000 })
    } finally {
      add.mockRestore()
      clock.mockRestore()
    }
  })

  it("reconciles by knowledge base ID even when a workspace deleted its copy", async () => {
    await processJob({ data })
    expect(syncWorkspaceGeminiStore).toHaveBeenCalledWith({
      knowledgeBaseId: data.knowledgeBaseId,
    })
  })
})
