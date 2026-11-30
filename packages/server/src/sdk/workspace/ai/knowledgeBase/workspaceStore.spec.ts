jest.mock("../rag/geminiRateLimit", () => ({
  throwIfGeminiIngestionCoolingDown: jest.fn(),
}))
import { Readable } from "stream"
import { KnowledgeBaseFileStatus, KnowledgeBaseType } from "@budibase/types"

const mockGetWorkspaceId = jest.fn()
const mockGetWorkspaceDB = jest.fn()
const mockListFiles = jest.fn()
const mockUpdateFile = jest.fn()
const mockCreateStore = jest.fn()
const mockIngestFile = jest.fn()
const mockDeleteDocument = jest.fn()
const mockDeleteStore = jest.fn()
const mockSyncKeyVectorStores = jest.fn()

jest.mock("@budibase/backend-core", () => {
  const actual = jest.requireActual("@budibase/backend-core")
  return {
    ...actual,
    events: { ai: { ragFileProcessed: jest.fn() } },
    context: {
      ...actual.context,
      getOrThrowWorkspaceId: (...args: any[]) => mockGetWorkspaceId(...args),
      getWorkspaceDB: (...args: any[]) => mockGetWorkspaceDB(...args),
    },
    locks: {
      ...actual.locks,
      doWithLock: async (
        _options: unknown,
        action: () => Promise<unknown>
      ) => ({
        result: await action(),
      }),
    },
    objectStore: {
      ...actual.objectStore,
      getReadStream: async () => ({
        stream: Readable.from([Buffer.from("file content")]),
      }),
    },
  }
})

jest.mock("./files", () => ({
  listKnowledgeBaseFiles: (...args: any[]) => mockListFiles(...args),
  updateKnowledgeBaseFile: (...args: any[]) => mockUpdateFile(...args),
}))

jest.mock("./geminiFileStore", () => ({
  resolveGeminiDocument: async (id: string) => id,
  deleteWorkspaceGeminiDocument: (...args: object[]) =>
    mockDeleteDocument(...args),
  createGeminiFileStore: (...args: any[]) => mockCreateStore(...args),
  ingestGeminiFile: (...args: any[]) => mockIngestFile(...args),
  deleteGeminiVectorStore: (...args: any[]) => mockDeleteStore(...args),
}))

jest.mock("../configs/litellm", () => ({
  syncKeyVectorStores: (...args: any[]) => mockSyncKeyVectorStores(...args),
}))

jest.mock("../rag/ragQueue", () => ({
  enqueueWorkspaceGeminiSync: jest.fn(),
}))

import {
  findWorkspaceGeminiStore,
  syncWorkspaceGeminiStore,
} from "./workspaceStore"

describe("workspace Gemini store", () => {
  const documents = new Map<string, Map<string, any>>()
  const knowledgeBase = {
    _id: "kb_1",
    name: "Knowledge",
    type: KnowledgeBaseType.GEMINI,
    config: { googleFileStoreId: "legacy-shared-store" },
  }
  const readyFile = {
    _id: "file_1",
    knowledgeBaseId: "kb_1",
    filename: "ready.md",
    objectStoreKey: "objects/ready.md",
    status: KnowledgeBaseFileStatus.READY,
  }

  beforeEach(() => {
    jest.resetAllMocks()
    documents.clear()
    mockCreateStore
      .mockResolvedValueOnce("dev-store")
      .mockResolvedValueOnce("prod-store")
      .mockResolvedValueOnce("replacement-store")
    mockIngestFile.mockResolvedValue({ fileId: "indexed-source" })
    mockDeleteStore.mockResolvedValue(undefined)
    mockSyncKeyVectorStores.mockResolvedValue(undefined)
    mockUpdateFile.mockImplementation(async file => {
      const files = await mockListFiles()
      const existing = files.find(
        (current: { _id: string }) => current._id === file._id
      )
      if (existing) {
        Object.assign(existing, file)
      }
      return file
    })
    mockGetWorkspaceDB.mockImplementation(() => {
      const workspaceId = mockGetWorkspaceId()
      let docs = documents.get(workspaceId)
      if (!docs) {
        docs = new Map()
        documents.set(workspaceId, docs)
      }
      return {
        tryGet: async (id: string) => docs!.get(id),
        allDocs: async ({
          startkey,
          endkey,
        }: {
          startkey: string
          endkey: string
        }) => ({
          rows: Array.from(docs!.values())
            .filter(doc => doc._id >= startkey && doc._id <= endkey)
            .map(doc => ({ doc })),
        }),
        put: async (doc: any) => {
          docs!.set(doc._id, doc)
          return { rev: "2-test" }
        },
        remove: async (doc: any) => {
          docs!.delete(doc._id)
        },
      }
    })
  })

  it("indexes the same file in separate workspace stores", async () => {
    mockListFiles.mockResolvedValue([readyFile])
    mockGetWorkspaceId.mockReturnValue("app_dev_1")
    await syncWorkspaceGeminiStore({ knowledgeBase })
    expect((await findWorkspaceGeminiStore("kb_1"))?.storeId).toBe("dev-store")
    mockGetWorkspaceId.mockReturnValue("app_1")
    await syncWorkspaceGeminiStore({ knowledgeBase })
    expect((await findWorkspaceGeminiStore("kb_1"))?.storeId).toBe("prod-store")
    expect(mockIngestFile).toHaveBeenCalledTimes(2)
  })

  it("replaces only changed documents and retains the store", async () => {
    mockGetWorkspaceId.mockReturnValue("app_dev_1")
    const unchanged = { ...readyFile, _id: "file_2" }
    mockListFiles.mockResolvedValue([readyFile, unchanged])
    await syncWorkspaceGeminiStore({ knowledgeBase })
    const replacement = {
      ...readyFile,
      objectStoreKey: "objects/replacement.md",
    }
    mockListFiles.mockResolvedValue([replacement, unchanged])
    await syncWorkspaceGeminiStore({ knowledgeBase })

    const store = await findWorkspaceGeminiStore("kb_1")
    expect(store?.storeId).toBe("dev-store")
    expect(store?.files.map(file => file.objectStoreKey)).toEqual([
      unchanged.objectStoreKey,
      replacement.objectStoreKey,
    ])
    expect(mockIngestFile).toHaveBeenCalledTimes(3)
    expect(mockDeleteDocument).toHaveBeenCalledTimes(1)
  })

  it("keeps an obsolete document recorded if deletion fails", async () => {
    mockGetWorkspaceId.mockReturnValue("app_dev_1")
    mockListFiles.mockResolvedValue([readyFile])
    await syncWorkspaceGeminiStore({ knowledgeBase })
    mockListFiles.mockResolvedValue([])
    mockDeleteDocument.mockRejectedValueOnce(new Error("delete failed"))
    await expect(syncWorkspaceGeminiStore({ knowledgeBase })).rejects.toThrow(
      "delete failed"
    )
    expect((await findWorkspaceGeminiStore("kb_1"))?.files).toHaveLength(1)
  })
})
