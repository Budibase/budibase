const mockGet = jest.fn()
const mockRemove = jest.fn()
const mockEnqueueWorkspaceGeminiSync = jest.fn()

jest.mock("@budibase/backend-core", () => {
  const actual = jest.requireActual("@budibase/backend-core")
  return {
    ...actual,
    context: {
      ...actual.context,
      getWorkspaceDB: () => ({ get: mockGet, remove: mockRemove }),
    },
  }
})

jest.mock("../rag/ragQueue", () => ({
  enqueueWorkspaceGeminiSync: (...args: any[]) =>
    mockEnqueueWorkspaceGeminiSync(...args),
}))

import { remove } from "./crud"

describe("remove knowledge base", () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockGet.mockResolvedValue({ _id: "kb_1" })
    mockRemove.mockResolvedValue(undefined)
    mockEnqueueWorkspaceGeminiSync.mockResolvedValue(undefined)
  })

  it("queues reconciliation after removing the base", async () => {
    await remove("kb_1")

    expect(mockRemove).toHaveBeenCalledWith({ _id: "kb_1" })
    expect(mockEnqueueWorkspaceGeminiSync).toHaveBeenCalledWith({
      knowledgeBaseId: "kb_1",
    })
  })
})
