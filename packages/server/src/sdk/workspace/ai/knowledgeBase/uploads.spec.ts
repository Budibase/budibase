const mockGetWorkspaceId = jest.fn()
const mockFindKnowledgeBase = jest.fn()
const mockGetKnowledgeBaseFileOrThrow = jest.fn()
const mockSetWorkspaceFileFailure = jest.fn()
const mockEnqueueWorkspaceGeminiSync = jest.fn()
const mockInvalidateActiveWorkspaceGeminiStore = jest.fn()

jest.mock("@budibase/backend-core", () => {
  const actual = jest.requireActual("@budibase/backend-core")
  return {
    ...actual,
    context: {
      getOrThrowWorkspaceId: (...args: any[]) => mockGetWorkspaceId(...args),
    },
  }
})

jest.mock("./crud", () => ({
  find: (...args: any[]) => mockFindKnowledgeBase(...args),
}))

jest.mock("./files", () => ({
  createKnowledgeBaseFile: jest.fn(),
  getKnowledgeBaseFileOrThrow: (...args: any[]) =>
    mockGetKnowledgeBaseFileOrThrow(...args),
}))

jest.mock("../rag/ragQueue", () => ({
  enqueueWorkspaceGeminiSync: (...args: object[]) =>
    mockEnqueueWorkspaceGeminiSync(...args),
}))

jest.mock("./workspaceStore", () => ({
  setWorkspaceFileFailure: (...args: object[]) =>
    mockSetWorkspaceFileFailure(...args),
  invalidateActiveWorkspaceGeminiStore: (...args: any[]) =>
    mockInvalidateActiveWorkspaceGeminiStore(...args),
}))

import { KnowledgeBaseFileStatus, KnowledgeBaseType } from "@budibase/types"
import {
  resetKnowledgeBaseStore,
  retryKnowledgeBaseFileIngestion,
  uploadKnowledgeBaseFile,
} from "./uploads"

describe("knowledgeBase uploads", () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockGetWorkspaceId.mockReturnValue("workspace_1")
    mockSetWorkspaceFileFailure.mockResolvedValue(undefined)
    mockEnqueueWorkspaceGeminiSync.mockResolvedValue(undefined)
  })

  it("throws 404 when knowledge base does not exist", async () => {
    mockFindKnowledgeBase.mockResolvedValue(undefined)

    await expect(
      uploadKnowledgeBaseFile({
        knowledgeBaseId: "kb_missing",
        filename: "notes.txt",
        buffer: Buffer.from("test"),
        uploadedBy: "user_1",
      })
    ).rejects.toMatchObject({
      status: 404,
      message: "Knowledge base not found",
    })
  })

  it("requeues a failed file and resets its processing state", async () => {
    mockGetKnowledgeBaseFileOrThrow.mockResolvedValue({
      _id: "kb_file_1",
      knowledgeBaseId: "kb_1",
      objectStoreKey: "workspace_1/path/file.txt",
      status: KnowledgeBaseFileStatus.FAILED,
      errorMessage: "processing failed",
      processedAt: "2025-01-01T00:00:00.000Z",
    })

    await retryKnowledgeBaseFileIngestion("kb_file_1")

    expect(mockSetWorkspaceFileFailure).toHaveBeenCalledWith({
      file: expect.objectContaining({ _id: "kb_file_1" }),
    })
    expect(mockEnqueueWorkspaceGeminiSync).toHaveBeenCalledWith({
      knowledgeBaseId: "kb_1",
    })
  })

  it("throws when trying to requeue a non-failed file", async () => {
    mockGetKnowledgeBaseFileOrThrow.mockResolvedValue({
      _id: "kb_file_1",
      knowledgeBaseId: "kb_1",
      objectStoreKey: "workspace_1/path/file.txt",
      status: KnowledgeBaseFileStatus.READY,
    })

    await expect(
      retryKnowledgeBaseFileIngestion("kb_file_1")
    ).rejects.toMatchObject({
      status: 400,
      message: "Knowledge base file is not in failed state",
    })
    expect(mockEnqueueWorkspaceGeminiSync).not.toHaveBeenCalled()
  })
})

it("invalidates only the workspace store and queues a rebuild on reset", async () => {
  await resetKnowledgeBaseStore({
    _id: "kb_1",
    name: "Support Docs",
    type: KnowledgeBaseType.GEMINI,
    config: { googleFileStoreId: "old-store-id" },
  })
  expect(mockInvalidateActiveWorkspaceGeminiStore).toHaveBeenCalledWith("kb_1")
  expect(mockEnqueueWorkspaceGeminiSync).toHaveBeenCalledWith({
    knowledgeBaseId: "kb_1",
  })
})
