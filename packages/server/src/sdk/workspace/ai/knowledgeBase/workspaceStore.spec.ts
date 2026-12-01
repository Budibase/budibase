jest.mock("../rag/geminiRateLimit", () => ({
  ...jest.requireActual("../rag/geminiRateLimit"),
  throwIfGeminiIngestionCoolingDown: jest.fn(),
}))
import { HTTPError } from "@budibase/backend-core"
import { Readable } from "stream"
import { AsyncLocalStorage } from "async_hooks"
const mockWorkspace = new AsyncLocalStorage<string>()
import { KnowledgeBaseFileStatus, KnowledgeBaseType } from "@budibase/types"

const mockGetWorkspaceId = jest.fn()
const mockGetWorkspaceDB = jest.fn()
const mockListFiles = jest.fn()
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
      getWorkspaceDB: () =>
        mockGetWorkspaceDB(mockWorkspace.getStore() ?? mockGetWorkspaceId()),
      getDevWorkspaceDB: () => mockGetWorkspaceDB("app_dev_1"),
      getProdWorkspaceId: () => "app_1",
      doInWorkspaceContext: (id: string, action: () => Promise<unknown>) =>
        mockWorkspace.run(id, action),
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
  listKnowledgeBaseFileDocuments: (...args: any[]) =>
    mockListFiles(mockWorkspace.getStore(), ...args),
}))

jest.mock("./geminiFileStore", () => ({
  ...jest.requireActual("./geminiFileStore"),
  resolveGeminiDocument: jest.fn(),
  registerGeminiFileStore: jest.fn(),
  readGeminiIndexedDocument: jest.fn(),
  hasGeminiDocumentScope: jest.fn(),
  findGeminiIndexedDocument: jest.fn(),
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
  resolveGeminiDocument,
  readGeminiIndexedDocument,
  hasGeminiDocumentScope,
} from "./geminiFileStore"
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
    jest.mocked(resolveGeminiDocument).mockImplementation(async id => id)
    jest
      .mocked(readGeminiIndexedDocument)
      .mockImplementation(async ({ document }) => ({
        name: document,
        state: "STATE_ACTIVE",
      }))
    jest.mocked(hasGeminiDocumentScope).mockReturnValue(true)
    mockCreateStore.mockResolvedValue("shared-store")
    let nextId = 0
    mockIngestFile.mockImplementation(async () => ({
      fileId: `document_${++nextId}`,
    }))
    mockDeleteStore.mockResolvedValue(undefined)
    mockSyncKeyVectorStores.mockResolvedValue(undefined)
    mockGetWorkspaceDB.mockImplementation(
      (workspaceId = mockGetWorkspaceId()) => {
        let docs = documents.get(workspaceId)
        if (!docs) {
          docs = new Map()
          documents.set(workspaceId, docs)
        }
        return {
          exists: async () => true,
          tryGet: async (id: string) =>
            id === knowledgeBase._id ? knowledgeBase : docs!.get(id),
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
      }
    )
  })

  it("promotes a dev-only document after its shared replacement is ready", async () => {
    mockListFiles.mockImplementation(async workspaceId =>
      workspaceId === "app_dev_1" ? [readyFile] : []
    )
    mockGetWorkspaceId.mockReturnValue("app_dev_1")
    await syncWorkspaceGeminiStore({ knowledgeBaseId: knowledgeBase._id })
    const dev = await findWorkspaceGeminiStore("kb_1")
    mockGetWorkspaceId.mockReturnValue("app_1")
    expect((await findWorkspaceGeminiStore("kb_1"))?.files).toEqual([])

    mockListFiles.mockResolvedValue([readyFile])
    jest.mocked(resolveGeminiDocument).mockResolvedValueOnce(undefined)
    await syncWorkspaceGeminiStore({ knowledgeBaseId: knowledgeBase._id })
    expect(mockDeleteDocument).not.toHaveBeenCalled()

    await syncWorkspaceGeminiStore({ knowledgeBaseId: knowledgeBase._id })
    const prod = await findWorkspaceGeminiStore("kb_1")
    expect(prod?.storeId).toBe(dev?.storeId)
    expect(prod?.files).toEqual([expect.objectContaining({ scope: "shared" })])
    expect(mockIngestFile.mock.calls.map(([file]) => file.scope)).toEqual([
      "dev",
      "shared",
    ])
    expect(mockIngestFile.mock.calls[0][0].filename).not.toBe(
      mockIngestFile.mock.calls[1][0].filename
    )
    expect(mockDeleteDocument).toHaveBeenCalledWith({
      storeId: "shared-store",
      document: "document_1",
    })
  })

  it("keeps the production version when development replaces a shared file", async () => {
    mockGetWorkspaceId.mockReturnValue("app_dev_1")
    mockListFiles.mockResolvedValue([readyFile])
    await syncWorkspaceGeminiStore({ knowledgeBaseId: knowledgeBase._id })

    const replacement = { ...readyFile, objectStoreKey: "objects/new.md" }
    mockListFiles.mockImplementation(async workspaceId =>
      workspaceId === "app_dev_1" ? [replacement] : [readyFile]
    )
    await syncWorkspaceGeminiStore({ knowledgeBaseId: knowledgeBase._id })
    expect((await findWorkspaceGeminiStore("kb_1"))?.files).toEqual([
      expect.objectContaining({
        scope: "dev",
        objectStoreKey: replacement.objectStoreKey,
      }),
    ])
    mockGetWorkspaceId.mockReturnValue("app_1")
    expect((await findWorkspaceGeminiStore("kb_1"))?.files).toEqual([
      expect.objectContaining({
        scope: "prod",
        objectStoreKey: readyFile.objectStoreKey,
      }),
    ])
    expect(mockDeleteDocument).toHaveBeenCalledTimes(1)
  })

  it("keeps a large store and indexes only the newest desired version", async () => {
    mockGetWorkspaceId.mockReturnValue("app_1")
    const existing = Array.from({ length: 10_000 }, (_, i) => ({
      fileId: `file_${i + 2}`,
      objectStoreKey: `objects/${i}.md`,
      sourceId: `existing_document_${i}`,
      scope: "shared",
    }))
    await mockGetWorkspaceDB("app_dev_1").put({
      _id: "sharedgeminiknowledgestore_kb_1",
      storeId: "existing-store",
      files: existing,
    })
    const unchanged = existing.map(({ fileId, objectStoreKey }) => ({
      ...readyFile,
      _id: fileId,
      objectStoreKey,
    }))

    // One queued sync sees the latest published file records when it starts.
    mockListFiles.mockResolvedValue([
      ...unchanged,
      { ...readyFile, objectStoreKey: "objects/latest.md" },
    ])
    await syncWorkspaceGeminiStore({ knowledgeBaseId: knowledgeBase._id })
    await syncWorkspaceGeminiStore({ knowledgeBaseId: knowledgeBase._id })

    expect(mockIngestFile).toHaveBeenCalledTimes(1)
    expect(mockCreateStore).not.toHaveBeenCalled()
    expect(mockDeleteDocument).not.toHaveBeenCalled()
    expect(
      (await findWorkspaceGeminiStore(knowledgeBase._id))?.files.at(-1)
    ).toMatchObject({
      fileId: readyFile._id,
      objectStoreKey: "objects/latest.md",
    })
  })

  it("continues indexing without consuming failure retries", async () => {
    mockGetWorkspaceId.mockReturnValue("app_1")
    mockListFiles.mockResolvedValue([readyFile])
    jest.mocked(resolveGeminiDocument).mockResolvedValueOnce(undefined)

    await expect(
      syncWorkspaceGeminiStore({ knowledgeBaseId: knowledgeBase._id })
    ).resolves.toBe(5_000)
    await expect(
      syncWorkspaceGeminiStore({ knowledgeBaseId: knowledgeBase._id })
    ).resolves.toBeUndefined()
    expect(mockIngestFile).toHaveBeenCalledTimes(1)
    expect(
      (await findWorkspaceGeminiStore(knowledgeBase._id))?.files
    ).toHaveLength(1)
  })

  it("retries a rejected file without reindexing an independent file", async () => {
    mockGetWorkspaceId.mockReturnValue("app_1")
    const goodFile = { ...readyFile, _id: "good_file" }
    mockListFiles.mockResolvedValue([readyFile, goodFile])
    const clock = jest.spyOn(Date, "now").mockReturnValue(100_000)
    try {
      mockIngestFile.mockRejectedValueOnce(new HTTPError("Invalid file", 400))
      await expect(
        syncWorkspaceGeminiStore({ knowledgeBaseId: knowledgeBase._id })
      ).resolves.toBe(10_000)
      expect(
        (await findWorkspaceGeminiStore("kb_1"))?.files.map(file => file.fileId)
      ).toEqual([goodFile._id])

      // Another trigger while the file is in backoff uses the same retry budget.
      await expect(
        syncWorkspaceGeminiStore({ knowledgeBaseId: knowledgeBase._id })
      ).resolves.toBe(10_000)
      expect(mockIngestFile).toHaveBeenCalledTimes(2)

      for (const now of [110_000, 130_000, 170_000, 250_000]) {
        clock.mockReturnValue(now)
        mockIngestFile.mockRejectedValueOnce(new HTTPError("Invalid file", 400))
        await syncWorkspaceGeminiStore({ knowledgeBaseId: knowledgeBase._id })
      }

      const store = await findWorkspaceGeminiStore("kb_1")
      expect(store?.failures?.[readyFile._id]).toEqual({
        objectStoreKey: readyFile.objectStoreKey,
        attempts: 5,
        message: "Invalid file",
      })
      await expect(
        syncWorkspaceGeminiStore({ knowledgeBaseId: knowledgeBase._id })
      ).resolves.toBeUndefined()
      expect(mockIngestFile).toHaveBeenCalledTimes(6)
      expect(mockCreateStore).toHaveBeenCalledTimes(1)
    } finally {
      clock.mockRestore()
    }
  })

  it("replaces only changed documents and retains the store", async () => {
    mockGetWorkspaceId.mockReturnValue("app_dev_1")
    const unchanged = { ...readyFile, _id: "file_2" }
    mockListFiles.mockResolvedValue([readyFile, unchanged])
    await syncWorkspaceGeminiStore({ knowledgeBaseId: knowledgeBase._id })
    const replacement = {
      ...readyFile,
      objectStoreKey: "objects/replacement.md",
    }
    mockListFiles.mockResolvedValue([replacement, unchanged])
    await syncWorkspaceGeminiStore({ knowledgeBaseId: knowledgeBase._id })

    const store = await findWorkspaceGeminiStore("kb_1")
    expect(store?.storeId).toBe("shared-store")
    expect(store?.files.map(file => file.objectStoreKey)).toEqual([
      unchanged.objectStoreKey,
      replacement.objectStoreKey,
    ])
    expect(mockIngestFile).toHaveBeenCalledTimes(3)
    expect(mockDeleteDocument).toHaveBeenCalledTimes(1)
  })

  it("removes a replacement with incorrect metadata and keeps the previous document", async () => {
    mockGetWorkspaceId.mockReturnValue("app_dev_1")
    mockListFiles.mockResolvedValue([readyFile])
    await syncWorkspaceGeminiStore({ knowledgeBaseId: knowledgeBase._id })

    mockListFiles.mockResolvedValue([
      { ...readyFile, objectStoreKey: "objects/replacement.md" },
    ])
    jest.mocked(hasGeminiDocumentScope).mockReturnValueOnce(false)
    await syncWorkspaceGeminiStore({ knowledgeBaseId: knowledgeBase._id })

    expect(mockDeleteDocument).toHaveBeenCalledTimes(1)
    expect(mockDeleteDocument).toHaveBeenCalledWith({
      storeId: "shared-store",
      document: "document_2",
    })
    expect((await findWorkspaceGeminiStore("kb_1"))?.files).toEqual([
      expect.objectContaining({ sourceId: "document_1" }),
    ])
  })

  it("keeps an obsolete document recorded if deletion fails", async () => {
    mockGetWorkspaceId.mockReturnValue("app_dev_1")
    mockListFiles.mockResolvedValue([readyFile])
    await syncWorkspaceGeminiStore({ knowledgeBaseId: knowledgeBase._id })
    mockListFiles.mockResolvedValue([])
    mockDeleteDocument.mockRejectedValueOnce(new Error("delete failed"))
    await expect(
      syncWorkspaceGeminiStore({ knowledgeBaseId: knowledgeBase._id })
    ).rejects.toThrow("delete failed")
    expect((await findWorkspaceGeminiStore("kb_1"))?.files).toHaveLength(1)
  })
})
