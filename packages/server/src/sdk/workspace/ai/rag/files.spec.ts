const mockDoWithLock = jest.fn()
const mockAgentsGetOrThrow = jest.fn()
const mockAgentsUpdate = jest.fn()
const mockKnowledgeBaseFind = jest.fn()
const mockKnowledgeBaseListFiles = jest.fn()
const mockKnowledgeBaseCreate = jest.fn()
const mockKnowledgeBaseGetFileOrThrow = jest.fn()
const mockKnowledgeBaseRemoveFile = jest.fn()
const mockKnowledgeBaseRemove = jest.fn()
const mockDeleteSharePointFilesForOperationSite = jest.fn()
const mockDeleteKnowledgeSourceSyncStateForOperation = jest.fn()
const mockReconcileAgentJobs = jest.fn()
const mockObjectStoreGetReadStream = jest.fn()
const mockEnsureWorkspaceGeminiStore = jest.fn()

const mockProcessorIngest = jest.fn()
const mockProcessorSearch = jest.fn()
const mockProcessorDelete = jest.fn()

jest.mock("@budibase/backend-core", () => {
  const actual = jest.requireActual("@budibase/backend-core")
  return {
    ...actual,
    locks: {
      ...actual.locks,
      doWithLock: (...args: any[]) => mockDoWithLock(...args),
    },
    objectStore: {
      ...actual.objectStore,
      getReadStream: (...args: any[]) => mockObjectStoreGetReadStream(...args),
    },
  }
})

jest.mock("..", () => ({
  agents: {
    getOrThrow: (...args: any[]) => mockAgentsGetOrThrow(...args),
    update: (...args: any[]) => mockAgentsUpdate(...args),
  },
  knowledgeBase: {
    find: (...args: any[]) => mockKnowledgeBaseFind(...args),
    listKnowledgeBaseFiles: (...args: any[]) =>
      mockKnowledgeBaseListFiles(...args),
    create: (...args: any[]) => mockKnowledgeBaseCreate(...args),
    getKnowledgeBaseFileOrThrow: (...args: any[]) =>
      mockKnowledgeBaseGetFileOrThrow(...args),
    removeKnowledgeBaseFile: (...args: any[]) =>
      mockKnowledgeBaseRemoveFile(...args),
    remove: (...args: any[]) => mockKnowledgeBaseRemove(...args),
  },
}))

jest.mock("../knowledgeBase/files", () => ({
  listKnowledgeBaseFiles: (...args: any[]) =>
    mockKnowledgeBaseListFiles(...args),
  removeKnowledgeBaseFile: (...args: any[]) =>
    mockKnowledgeBaseRemoveFile(...args),
}))

jest.mock("./sources/sharepoint/sharepoint", () => ({
  deleteSharePointFilesForOperationSite: (...args: any[]) =>
    mockDeleteSharePointFilesForOperationSite(...args),
  deleteKnowledgeSourceSyncStateForOperation: (...args: any[]) =>
    mockDeleteKnowledgeSourceSyncStateForOperation(...args),
}))

jest.mock("./sources/knowledgeSourceSyncQueue", () => ({
  reconcileAgentJobs: (...args: any[]) => mockReconcileAgentJobs(...args),
}))

jest.mock("../knowledgeBase/workspaceStore", () => ({
  ensureWorkspaceGeminiStore: (...args: any[]) =>
    mockEnsureWorkspaceGeminiStore(...args),
}))

jest.mock("./processors/gemini", () => ({
  GeminiRagProcessor: jest.fn().mockImplementation(() => ({
    ingestKnowledgeBaseFile: (...args: any[]) => mockProcessorIngest(...args),
    search: async (...args: any[]) => {
      const result = await mockProcessorSearch(...args)
      return Array.isArray(result) ? { chunks: result } : result
    },
    deleteFiles: (...args: any[]) => mockProcessorDelete(...args),
  })),
}))

import {
  AgentKnowledgeSourceType,
  Agent,
  DocumentType,
  KnowledgeBase,
  KnowledgeBaseFile,
  KnowledgeBaseFileStatus,
  KnowledgeBaseFileSourceType,
  KnowledgeBaseType,
  SEPARATOR,
} from "@budibase/types"
import { Readable } from "stream"
import { GeminiRagProcessor } from "./processors/gemini"
import {
  deleteKnowledgeBaseFileChunks,
  deleteFileForAgent,
  ingestKnowledgeBaseFile,
  cleanupKnowledgeForOperation,
  retrieveContextForOperation,
} from "./files"
import { removeDisconnectedSharePointFiles } from "../knowledgeBase/publish"
import { generator } from "@budibase/backend-core/tests"

describe("rag files", () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockEnsureWorkspaceGeminiStore.mockImplementation(async () => ({
      storeId: "workspace-store-1",
      files:
        (await mockKnowledgeBaseListFiles.mock.results.at(-1)?.value)
          ?.filter(
            (file: KnowledgeBaseFile) =>
              file.status === KnowledgeBaseFileStatus.READY
          )
          .map((file: KnowledgeBaseFile) => ({
            fileId: file._id,
            sourceId: file.ragSourceId,
            objectStoreKey: file.objectStoreKey,
          })) ?? [],
    }))
    mockDoWithLock.mockImplementation(async (_opts: unknown, fn: any) => ({
      result: await fn(),
    }))
  })

  describe("ingestKnowledgeBaseFile", () => {
    it("delegates ingestion to the Gemini processor", async () => {
      const knowledgeBase: KnowledgeBase = {
        _id: "kb_123",
        name: "Knowledge Base",
        type: KnowledgeBaseType.GEMINI,
        config: {
          googleFileStoreId: "file-store-1",
        },
      }

      const knowledgeBaseFile: KnowledgeBaseFile = {
        _id: "file_123",
        knowledgeBaseId: "kb_123",
        filename: "test.txt",
        objectStoreKey: "key",
        ragSourceId: "rag_source_123",
        status: KnowledgeBaseFileStatus.PROCESSING,
        uploadedBy: "user_123",
      }

      const fileBuffer = Buffer.from("hello world")

      await ingestKnowledgeBaseFile(
        knowledgeBase,
        knowledgeBaseFile,
        fileBuffer
      )

      expect(GeminiRagProcessor).toHaveBeenCalledTimes(1)
      expect(GeminiRagProcessor).toHaveBeenCalledWith(knowledgeBase)
      expect(mockProcessorIngest).toHaveBeenCalledTimes(1)
      expect(mockProcessorIngest).toHaveBeenCalledWith(
        knowledgeBaseFile,
        fileBuffer
      )
    })

    it("throws when knowledge base id is missing", async () => {
      const knowledgeBase = {
        name: "Knowledge Base",
        type: KnowledgeBaseType.GEMINI,
        config: {
          googleFileStoreId: "file-store-1",
        },
      } as KnowledgeBase

      const knowledgeBaseFile: KnowledgeBaseFile = {
        _id: "file_123",
        knowledgeBaseId: "kb_123",
        filename: "test.txt",
        objectStoreKey: "key",
        ragSourceId: "rag_source_123",
        status: KnowledgeBaseFileStatus.PROCESSING,
        uploadedBy: "user_123",
      }

      await expect(
        ingestKnowledgeBaseFile(
          knowledgeBase,
          knowledgeBaseFile,
          Buffer.from("x")
        )
      ).rejects.toThrow("Knowledge base id not set")
    })
  })

  describe("deleteKnowledgeBaseFileChunks", () => {
    it("delegates delete calls to the Gemini processor", async () => {
      const knowledgeBase: KnowledgeBase = {
        _id: "kb_123",
        name: "Knowledge Base",
        type: KnowledgeBaseType.GEMINI,
        config: {
          googleFileStoreId: "file-store-1",
        },
      }

      await deleteKnowledgeBaseFileChunks(knowledgeBase, [
        "source-1",
        "source-2",
      ])

      expect(GeminiRagProcessor).toHaveBeenCalledWith(knowledgeBase)
      expect(mockProcessorDelete).toHaveBeenCalledWith(["source-1", "source-2"])
    })

    it("does not call processor when there are no source ids", async () => {
      const knowledgeBase: KnowledgeBase = {
        _id: "kb_123",
        name: "Knowledge Base",
        type: KnowledgeBaseType.GEMINI,
        config: {
          googleFileStoreId: "file-store-1",
        },
      }

      await deleteKnowledgeBaseFileChunks(knowledgeBase, [])

      expect(mockProcessorDelete).not.toHaveBeenCalled()
    })
  })

  describe("deleteFileForAgent", () => {
    it("deletes file when its parsed knowledge base belongs to the agent", async () => {
      const knowledgeBaseId = `${DocumentType.KNOWLEDGE_BASE}${SEPARATOR}abc123`
      const fileId = `${DocumentType.KNOWLEDGE_BASE_FILE}${SEPARATOR}${knowledgeBaseId}${SEPARATOR}file123`
      const file = {
        _id: fileId,
        knowledgeBaseId,
        filename: "test.txt",
        objectStoreKey: "obj",
        ragSourceId: "source-1",
        status: KnowledgeBaseFileStatus.READY,
        uploadedBy: "user_1",
      } as KnowledgeBaseFile
      const knowledgeBase = {
        _id: knowledgeBaseId,
        name: "KB",
        type: KnowledgeBaseType.GEMINI,
        config: { googleFileStoreId: "store_1" },
      } as KnowledgeBase

      mockKnowledgeBaseGetFileOrThrow.mockResolvedValue(file)
      mockAgentsGetOrThrow.mockResolvedValue({
        _id: "agent_1",
        operations: [
          {
            id: "operation_1",
            name: "Main operation",
            live: false,
            knowledgeBases: [knowledgeBaseId],
          },
        ],
      } as Partial<Agent>)
      mockKnowledgeBaseFind.mockResolvedValue(knowledgeBase)

      await deleteFileForAgent("agent_1", fileId)

      expect(mockKnowledgeBaseRemoveFile).toHaveBeenCalledWith(
        knowledgeBase,
        file
      )
    })
  })

  describe("removeDisconnectedSharePointFiles", () => {
    it("removes SharePoint files when no operation references the knowledge base", async () => {
      const knowledgeBase: KnowledgeBase = {
        _id: "kb_123",
        name: "Knowledge Base",
        type: KnowledgeBaseType.GEMINI,
        config: { googleFileStoreId: "store_1" },
      }
      const sharePointFile: KnowledgeBaseFile = {
        _id: "sharepoint_file",
        knowledgeBaseId: "kb_123",
        filename: "sharepoint.md",
        objectStoreKey: "objects/sharepoint.md",
        status: KnowledgeBaseFileStatus.READY,
        uploadedBy: "sharepoint:source_1",
        source: {
          type: KnowledgeBaseFileSourceType.SHAREPOINT_SITE,
          knowledgeSourceId: "source_1",
          siteId: "removed_site",
          driveId: "drive_1",
          itemId: "sharepoint_file",
          path: "sharepoint.md",
        },
      }
      const manualFile: KnowledgeBaseFile = {
        ...sharePointFile,
        _id: "manual_file",
        source: undefined,
      }
      mockKnowledgeBaseListFiles.mockResolvedValue([sharePointFile, manualFile])
      const agent: Agent = {
        _id: "agent_1",
        name: "Agent",
        aiconfig: "config_1",
        operations: [
          {
            id: "operation_1",
            name: "Main operation",
            live: true,
            knowledgeBases: [],
            knowledgeSources: [],
            allowKnowledgeSourceDownload: false,
          },
        ],
      }

      await removeDisconnectedSharePointFiles({
        agents: [agent],
        knowledgeBases: [knowledgeBase],
      })

      expect(mockKnowledgeBaseRemoveFile).toHaveBeenCalledWith(
        knowledgeBase,
        sharePointFile
      )
      expect(mockKnowledgeBaseRemoveFile).toHaveBeenCalledTimes(1)
    })

    it("removes production files for a disconnected site and keeps other knowledge", async () => {
      const knowledgeBase: KnowledgeBase = {
        _id: "kb_123",
        name: "Knowledge Base",
        type: KnowledgeBaseType.GEMINI,
        config: { googleFileStoreId: "store_1" },
      }
      const sharePointFile = (fileId: string, siteId: string) => ({
        _id: fileId,
        knowledgeBaseId: "kb_123",
        filename: `${fileId}.md`,
        objectStoreKey: `objects/${fileId}.md`,
        status: KnowledgeBaseFileStatus.READY,
        uploadedBy: "sharepoint:source_1",
        source: {
          type: KnowledgeBaseFileSourceType.SHAREPOINT_SITE,
          knowledgeSourceId: "source_1",
          siteId,
          driveId: "drive_1",
          itemId: fileId,
          path: `${fileId}.md`,
        },
      })
      const removedFile = sharePointFile("removed_file", "removed_site")
      const retainedFile = sharePointFile("retained_file", "retained_site")
      const manualFile = {
        ...retainedFile,
        _id: "manual_file",
        source: undefined,
      }
      const agent = {
        _id: "agent_1",
        operations: [
          {
            id: "operation_1",
            name: "Main operation",
            live: true,
            knowledgeBases: ["kb_123"],
            knowledgeSources: [
              {
                id: "source_2",
                type: AgentKnowledgeSourceType.SHAREPOINT,
                config: {
                  datasourceId: "datasource_1",
                  authConfigId: "auth_1",
                  site: { id: "retained_site" },
                },
              },
            ],
          },
        ],
      } as Agent
      mockKnowledgeBaseListFiles.mockResolvedValue([
        removedFile,
        retainedFile,
        manualFile,
      ])

      await removeDisconnectedSharePointFiles({
        agents: [agent],
        knowledgeBases: [knowledgeBase],
      })

      expect(mockKnowledgeBaseRemoveFile).toHaveBeenCalledWith(
        knowledgeBase,
        removedFile
      )
      expect(mockKnowledgeBaseRemoveFile).toHaveBeenCalledTimes(1)
    })
  })

  describe("retrieveContextForOperation", () => {
    const defaultKnowledgeBase: KnowledgeBase = {
      _id: "kb_123",
      name: "Knowledge Base",
      type: KnowledgeBaseType.GEMINI,
      config: {
        googleFileStoreId: "file-store-1",
      },
    }
    const defaultAgent = {
      _id: "agent_1",
      operations: [
        {
          id: "operation_1",
          name: "Main operation",
          live: true,
          knowledgeBases: [defaultKnowledgeBase._id],
        },
      ],
    } as Agent

    it("returns no knowledge when the workspace store is blocked", async () => {
      mockKnowledgeBaseFind.mockResolvedValue(defaultKnowledgeBase)
      mockKnowledgeBaseListFiles.mockResolvedValue([
        {
          _id: "file_1",
          knowledgeBaseId: "kb_123",
          filename: "ready.md",
          objectStoreKey: "objects/ready.md",
          status: KnowledgeBaseFileStatus.READY,
        },
      ])
      mockEnsureWorkspaceGeminiStore.mockResolvedValue(undefined)

      const result = await retrieveContextForOperation(
        defaultAgent,
        "operation_1",
        "What is in the file?"
      )

      expect(result).toEqual({ text: "", chunks: [], sources: [] })
      expect(mockProcessorSearch).not.toHaveBeenCalled()
    })

    it.each([
      ["new file", []],
      [
        "replaced file",
        [
          {
            fileId: "file_1",
            objectStoreKey: "objects/previous.md",
            sourceId: "source-1",
          },
        ],
      ],
    ])("withholds answers from a store with a %s", async (_scenario, files) => {
      mockKnowledgeBaseFind.mockResolvedValue(defaultKnowledgeBase)
      mockKnowledgeBaseListFiles.mockResolvedValue([
        {
          _id: "file_1",
          knowledgeBaseId: "kb_123",
          filename: "current.md",
          objectStoreKey: "objects/current.md",
          status: KnowledgeBaseFileStatus.READY,
        },
      ])
      mockEnsureWorkspaceGeminiStore.mockResolvedValue({
        storeId: "previous-store",
        files,
      })
      mockProcessorSearch.mockResolvedValue({
        chunks: [],
        answer: "Content from the previous store",
      })

      const result = await retrieveContextForOperation(
        defaultAgent,
        "operation_1",
        "What is in the file?"
      )

      expect(result).toEqual({ text: "", chunks: [], sources: [] })
      expect(mockProcessorSearch).not.toHaveBeenCalled()
    })

    it("throws when the operation is not found on the agent", async () => {
      const agent = {
        _id: "agent_1",
        operations: [
          {
            id: "operation_1",
            name: "Main operation",
            live: true,
            knowledgeBases: [defaultKnowledgeBase._id],
          },
        ],
      } as Agent

      await expect(
        retrieveContextForOperation(
          agent,
          "missing_operation",
          "What is Budibase?"
        )
      ).rejects.toThrow("Operation not found for this agent")
      expect(mockKnowledgeBaseFind).not.toHaveBeenCalled()
      expect(mockProcessorSearch).not.toHaveBeenCalled()
    })

    it("returns empty context without searching when operation is not live", async () => {
      const agent = {
        _id: "agent_1",
        operations: [
          {
            id: "operation_1",
            name: "Main operation",
            live: false,
            knowledgeBases: [defaultKnowledgeBase._id],
          },
        ],
      } as Agent

      const result = await retrieveContextForOperation(
        agent,
        "operation_1",
        "What is Budibase?"
      )

      expect(result).toEqual({
        text: "",
        chunks: [],
        sources: [],
      })
      expect(mockKnowledgeBaseFind).not.toHaveBeenCalled()
      expect(mockProcessorSearch).not.toHaveBeenCalled()
    })

    it("returns empty context without searching when no knowledge bases are configured", async () => {
      const agent = {
        _id: "agent_1",
        name: "agent_name",
        aiconfig: "config",
        operations: [
          {
            id: "operation_1",
            name: "Main operation",
            live: true,
            knowledgeBases: [],
            allowKnowledgeSourceDownload: generator.bool(),
          },
        ],
      } satisfies Agent

      const result = await retrieveContextForOperation(
        agent,
        "operation_1",
        "What is Budibase?"
      )

      expect(result).toEqual({
        text: "",
        chunks: [],
        sources: [],
      })
      expect(mockKnowledgeBaseFind).not.toHaveBeenCalled()
      expect(mockProcessorSearch).not.toHaveBeenCalled()
    })

    it("returns empty context for an empty question", async () => {
      const agent = {
        _id: "agent_1",
        operations: [
          {
            id: "operation_1",
            name: "Main operation",
            live: false,
            knowledgeBases: ["kb_1"],
          },
        ],
      } as Agent

      const result = await retrieveContextForOperation(
        agent,
        "operation_1",
        "  "
      )

      expect(result).toEqual({
        text: "",
        chunks: [],
        sources: [],
      })
    })

    it("returns empty context when knowledge base ids are invalid", async () => {
      const agent = {
        _id: "agent_1",
        operations: [
          {
            id: "operation_1",
            name: "Main operation",
            live: true,
            knowledgeBases: ["missing_1", "missing_2"],
          },
        ],
      } as Agent
      mockKnowledgeBaseFind.mockResolvedValue(undefined)

      const result = await retrieveContextForOperation(
        agent,
        "operation_1",
        "What is Budibase?"
      )

      expect(result).toEqual({
        text: "",
        chunks: [],
        sources: [],
      })
    })

    it("maps chunks to source metadata", async () => {
      mockKnowledgeBaseFind.mockResolvedValue(defaultKnowledgeBase)
      mockKnowledgeBaseListFiles.mockResolvedValue([
        {
          _id: "file_1",
          knowledgeBaseId: "kb_123",
          filename: "policy.md",
          objectStoreKey: "obj",
          ragSourceId: "source-1",
          status: KnowledgeBaseFileStatus.READY,
          uploadedBy: "user_1",
        } as KnowledgeBaseFile,
      ])
      mockProcessorSearch.mockResolvedValue([
        {
          source: "policy.md",
          chunkText: "4-day in-office policy",
        },
      ])

      const result = await retrieveContextForOperation(
        defaultAgent,
        "operation_1",
        "What is the policy?"
      )

      expect(result.text).toBe("4-day in-office policy")
      expect(result.chunks).toEqual([
        {
          source: "source-1",
          chunkText: "4-day in-office policy",
        },
      ])
      expect(result.sources).toEqual([
        {
          sourceId: "source-1",
          fileId: "file_1",
          filename: "policy.md",
        },
      ])
    })

    it("preserves an answer when Gemini supplies no grounding passages", async () => {
      mockKnowledgeBaseFind.mockResolvedValue(defaultKnowledgeBase)
      mockKnowledgeBaseListFiles.mockResolvedValue([
        {
          _id: "file_1",
          knowledgeBaseId: "kb_123",
          filename: "strategy.md",
          objectStoreKey: "objects/strategy.md",
          ragSourceId: "source-1",
          status: KnowledgeBaseFileStatus.READY,
          uploadedBy: "user_1",
        } as KnowledgeBaseFile,
      ])
      mockProcessorSearch.mockResolvedValue({
        chunks: [],
        answer: "The Cooldown period starts in November 2026.",
      })

      const result = await retrieveContextForOperation(
        defaultAgent,
        "operation_1",
        "When does the Cooldown period start?"
      )

      expect(result).toEqual({
        text: "",
        chunks: [],
        sources: [],
        answer: "The Cooldown period starts in November 2026.",
      })
    })

    it("passes each resolved workspace store id to the Gemini processor", async () => {
      const baseFile = {
        _id: "base_file",
        knowledgeBaseId: "kb_123",
        filename: "base.md",
        objectStoreKey: "objects/base.md",
        status: KnowledgeBaseFileStatus.READY,
        uploadedBy: "user_1",
      }
      const devFile = {
        ...baseFile,
        _id: "dev_file",
        filename: "dev.md",
        objectStoreKey: "objects/dev.md",
      }
      mockKnowledgeBaseFind.mockResolvedValue(defaultKnowledgeBase)
      mockKnowledgeBaseListFiles
        .mockResolvedValueOnce([baseFile, devFile])
        .mockResolvedValueOnce([baseFile])
        .mockResolvedValueOnce([baseFile, devFile])
        .mockResolvedValueOnce([baseFile])
      mockEnsureWorkspaceGeminiStore
        .mockResolvedValueOnce({
          storeId: "dev-store",
          files: [baseFile, devFile].map(file => ({
            fileId: file._id,
            objectStoreKey: file.objectStoreKey,
            sourceId: file._id,
          })),
        })
        .mockResolvedValueOnce({
          storeId: "prod-old-store",
          files: [
            {
              fileId: baseFile._id,
              objectStoreKey: baseFile.objectStoreKey,
              sourceId: baseFile._id,
            },
          ],
        })
        .mockResolvedValueOnce({
          storeId: "prod-new-store",
          files: [baseFile, devFile].map(file => ({
            fileId: file._id,
            objectStoreKey: file.objectStoreKey,
            sourceId: file._id,
          })),
        })
        .mockResolvedValueOnce({
          storeId: "dev-rebuilt-store",
          files: [
            {
              fileId: baseFile._id,
              objectStoreKey: baseFile.objectStoreKey,
              sourceId: baseFile._id,
            },
          ],
        })
      const answersByStore = new Map([
        ["dev-store", "Dev answer"],
        ["prod-old-store", "Prod old answer"],
        ["prod-new-store", "Prod new answer"],
        ["dev-rebuilt-store", "Dev deleted answer"],
      ])
      mockProcessorSearch.mockImplementation(async () => {
        const calls = (GeminiRagProcessor as jest.Mock).mock.calls
        const activeStoreId = calls.at(-1)?.[0].config.googleFileStoreId
        return { chunks: [], answer: answersByStore.get(activeStoreId) }
      })

      const answers = []
      for (let index = 0; index < 4; index++) {
        const result = await retrieveContextForOperation(
          defaultAgent,
          "operation_1",
          "What is in the files?"
        )
        answers.push(result.answer)
      }

      expect(answers).toEqual([
        "Dev answer",
        "Prod old answer",
        "Prod new answer",
        "Dev deleted answer",
      ])
      expect(
        (GeminiRagProcessor as jest.Mock).mock.calls.map(
          ([knowledgeBase]) => knowledgeBase.config.googleFileStoreId
        )
      ).toEqual([
        "dev-store",
        "prod-old-store",
        "prod-new-store",
        "dev-rebuilt-store",
      ])
    })

    it("keeps grounding passages with unmatched URIs without citing a file", async () => {
      mockKnowledgeBaseFind.mockResolvedValue(defaultKnowledgeBase)
      mockKnowledgeBaseListFiles.mockResolvedValue([
        {
          _id: "file_1",
          knowledgeBaseId: "kb_123",
          filename: "strategy.md",
          objectStoreKey: "objects/strategy.md",
          ragSourceId: "source-1",
          status: KnowledgeBaseFileStatus.READY,
          uploadedBy: "user_1",
        } as KnowledgeBaseFile,
      ])
      mockProcessorSearch.mockResolvedValue({
        chunks: [
          {
            source: "https://example.com/file/opaque-id",
            chunkText: "The Cooldown period starts in November 2026.",
            preserveIfSourceUnmatched: true,
          },
        ],
      })

      const result = await retrieveContextForOperation(
        defaultAgent,
        "operation_1",
        "When does the Cooldown period start?"
      )

      expect(result).toEqual({
        text: "The Cooldown period starts in November 2026.",
        chunks: [{ chunkText: "The Cooldown period starts in November 2026." }],
        sources: [],
      })
    })

    it("includes shared passages once while preserving every source and chunk", async () => {
      mockKnowledgeBaseFind.mockResolvedValue(defaultKnowledgeBase)
      mockKnowledgeBaseListFiles.mockResolvedValue([
        {
          _id: "file_1",
          knowledgeBaseId: "kb_123",
          filename: "policy.md",
          objectStoreKey: "objects/policy.md",
          ragSourceId: "source-policy",
          status: KnowledgeBaseFileStatus.READY,
          uploadedBy: "user_1",
        },
        {
          _id: "file_2",
          knowledgeBaseId: "kb_123",
          filename: "guide.md",
          objectStoreKey: "objects/guide.md",
          ragSourceId: "source-guide",
          status: KnowledgeBaseFileStatus.READY,
          uploadedBy: "user_1",
        },
      ] satisfies KnowledgeBaseFile[])
      mockProcessorSearch.mockResolvedValue([
        { source: "source-policy", chunkText: "Submit notes monthly." },
        {
          source: "source-policy",
          chunkText: "Submit notes monthly and save twice.",
        },
        { source: "guide.md", chunkText: "Click Save Note twice." },
        {
          source: "guide.md",
          chunkText: "Submit notes monthly and save twice.",
        },
      ])

      const result = await retrieveContextForOperation(
        defaultAgent,
        "operation_1",
        "How should I submit notes?"
      )

      expect(result).toEqual({
        text: "Submit notes monthly.\n\nSubmit notes monthly and save twice.\n\nClick Save Note twice.",
        chunks: [
          { source: "source-policy", chunkText: "Submit notes monthly." },
          {
            source: "source-policy",
            chunkText: "Submit notes monthly and save twice.",
          },
          { source: "source-guide", chunkText: "Click Save Note twice." },
          {
            source: "source-guide",
            chunkText: "Submit notes monthly and save twice.",
          },
        ],
        sources: [
          {
            sourceId: "source-policy",
            fileId: "file_1",
            filename: "policy.md",
          },
          {
            sourceId: "source-guide",
            fileId: "file_2",
            filename: "guide.md",
          },
        ],
      })
    })

    it("returns exact tabular row matches and continues searching other sources", async () => {
      mockKnowledgeBaseFind.mockResolvedValue(defaultKnowledgeBase)
      mockKnowledgeBaseListFiles.mockResolvedValue([
        {
          _id: "file_1",
          knowledgeBaseId: "kb_123",
          filename: "users.csv",
          mimetype: "text/csv",
          objectStoreKey: "objects/users.csv",
          ragSourceId: "source-users",
          status: KnowledgeBaseFileStatus.READY,
          uploadedBy: "user_1",
        } as KnowledgeBaseFile,
        {
          _id: "file_2",
          knowledgeBaseId: "kb_123",
          filename: "policy.md",
          objectStoreKey: "objects/policy.md",
          ragSourceId: "source-policy",
          status: KnowledgeBaseFileStatus.READY,
          uploadedBy: "user_1",
        } as KnowledgeBaseFile,
      ])
      mockObjectStoreGetReadStream.mockResolvedValue({
        stream: Readable.from([
          Buffer.from(
            [
              "Name,Age,Favorite number,Is admin",
              "User 99,75,63,0",
              "User 991,40,66,1",
            ].join("\n")
          ),
        ]),
      })
      mockProcessorSearch.mockResolvedValue([
        {
          source: "users.csv",
          chunkText: "Name: User 99\nAge: 75",
        },
        {
          source: "users.csv",
          chunkText: "Sheet notes: Favorite number is a seeded random field.",
        },
        {
          source: "policy.md",
          chunkText: "Admins can approve workspace requests.",
        },
      ])

      const result = await retrieveContextForOperation(
        defaultAgent,
        "operation_1",
        "What are the details for User 991?"
      )

      expect(mockObjectStoreGetReadStream).toHaveBeenCalledWith(
        expect.any(String),
        "objects/users.csv"
      )
      expect(mockProcessorSearch).toHaveBeenCalledWith(
        "What are the details for User 991?"
      )
      expect(result.text).toContain("Exact tabular match from File: users.csv")
      expect(result.text).toContain("Row 3 in users.csv")
      expect(result.text).toContain("Name: User 991")
      expect(result.text).toContain("Age: 40")
      expect(result.text).toContain("Favorite number: 66")
      expect(result.text).toContain("Is admin: 1")
      expect(result.text).toContain(
        "Sheet notes: Favorite number is a seeded random field."
      )
      expect(result.text).toContain("Admins can approve workspace requests.")
      expect(result.text).not.toContain("Age: 75")
      const exactChunk = result.chunks[0]
      expect(result.chunks).toEqual([
        {
          source: "source-users",
          chunkText: exactChunk.chunkText,
        },
        {
          source: "source-users",
          chunkText: "Sheet notes: Favorite number is a seeded random field.",
        },
        {
          source: "source-policy",
          chunkText: "Admins can approve workspace requests.",
        },
      ])
      expect(result.sources).toEqual([
        {
          sourceId: "source-users",
          fileId: "file_1",
          filename: "users.csv",
        },
        {
          sourceId: "source-policy",
          fileId: "file_2",
          filename: "policy.md",
        },
      ])
    })

    it("keeps multiple exact tabular matches from the same file", async () => {
      mockKnowledgeBaseFind.mockResolvedValue(defaultKnowledgeBase)
      mockKnowledgeBaseListFiles.mockResolvedValue([
        {
          _id: "file_1",
          knowledgeBaseId: "kb_123",
          filename: "users.csv",
          mimetype: "text/csv",
          objectStoreKey: "objects/users.csv",
          ragSourceId: "source-users",
          status: KnowledgeBaseFileStatus.READY,
          uploadedBy: "user_1",
        } as KnowledgeBaseFile,
      ])
      mockObjectStoreGetReadStream.mockResolvedValue({
        stream: Readable.from([
          Buffer.from(
            [
              "Name,Age,Favorite number,Is admin",
              "User 990,61,40,1",
              "User 991,40,66,1",
              "User 992,37,79,1",
            ].join("\n")
          ),
        ]),
      })
      mockProcessorSearch.mockResolvedValue([])

      const result = await retrieveContextForOperation(
        defaultAgent,
        "operation_1",
        "Compare User 991 and User 992"
      )

      expect(result.chunks).toHaveLength(2)
      expect(result.text).toContain("Name: User 991")
      expect(result.text).toContain("Age: 40")
      expect(result.text).toContain("Name: User 992")
      expect(result.text).toContain("Age: 37")
      expect(result.text).not.toContain("Name: User 990")
      expect(result.sources).toEqual([
        {
          sourceId: "source-users",
          fileId: "file_1",
          filename: "users.csv",
        },
      ])
    })

    it("keeps unsourced chunks in context but excludes them from source metadata", async () => {
      mockKnowledgeBaseFind.mockResolvedValue(defaultKnowledgeBase)
      mockKnowledgeBaseListFiles.mockResolvedValue([
        {
          _id: "file_1",
          knowledgeBaseId: "kb_123",
          filename: "policy.md",
          objectStoreKey: "obj",
          ragSourceId: "source-ready",
          status: KnowledgeBaseFileStatus.READY,
          uploadedBy: "user_1",
        } as KnowledgeBaseFile,
      ])
      mockProcessorSearch.mockResolvedValue([
        {
          chunkText: "General policy context",
        },
        {
          source: "source-ready",
          chunkText: "Current policy",
        },
      ])

      const result = await retrieveContextForOperation(
        defaultAgent,
        "operation_1",
        "What is policy?"
      )

      expect(result.text).toBe("General policy context\n\nCurrent policy")
      expect(result.chunks).toEqual([
        {
          chunkText: "General policy context",
        },
        {
          source: "source-ready",
          chunkText: "Current policy",
        },
      ])
      expect(result.sources).toEqual([
        {
          sourceId: "source-ready",
          fileId: "file_1",
          filename: "policy.md",
        },
      ])
    })

    it("filters out chunks whose source is not in current ready files", async () => {
      mockKnowledgeBaseFind.mockResolvedValue(defaultKnowledgeBase)
      mockKnowledgeBaseListFiles.mockResolvedValue([
        {
          _id: "file_1",
          knowledgeBaseId: "kb_123",
          filename: "policy.md",
          objectStoreKey: "obj",
          ragSourceId: "source-ready",
          status: KnowledgeBaseFileStatus.READY,
          uploadedBy: "user_1",
        } as KnowledgeBaseFile,
      ])
      mockProcessorSearch.mockResolvedValue([
        {
          source: "source-ready",
          chunkText: "Current policy",
        },
        {
          source: "source-deleted",
          chunkText: "Old deleted policy",
        },
      ])

      const result = await retrieveContextForOperation(
        defaultAgent,
        "operation_1",
        "What is policy?"
      )

      expect(result.text).toBe("Current policy")
      expect(result.chunks).toEqual([
        {
          source: "source-ready",
          chunkText: "Current policy",
        },
      ])
      expect(result.sources).toEqual([
        {
          sourceId: "source-ready",
          fileId: "file_1",
          filename: "policy.md",
        },
      ])
    })

    it("searches processor once when ready files exist", async () => {
      mockKnowledgeBaseFind.mockResolvedValue(defaultKnowledgeBase)
      mockKnowledgeBaseListFiles.mockResolvedValue([
        {
          _id: "file_1",
          knowledgeBaseId: "kb_123",
          filename: "policy.md",
          objectStoreKey: "obj",
          ragSourceId: "source-ready-1",
          status: KnowledgeBaseFileStatus.READY,
          uploadedBy: "user_1",
        } as KnowledgeBaseFile,
        {
          _id: "file_2",
          knowledgeBaseId: "kb_123",
          filename: "old-policy.md",
          objectStoreKey: "obj",
          ragSourceId: "source-processing",
          status: KnowledgeBaseFileStatus.PROCESSING,
          uploadedBy: "user_1",
        } as KnowledgeBaseFile,
        {
          _id: "file_3",
          knowledgeBaseId: "kb_123",
          filename: "handbook.md",
          objectStoreKey: "obj",
          ragSourceId: "source-ready-2",
          status: KnowledgeBaseFileStatus.READY,
          uploadedBy: "user_1",
        } as KnowledgeBaseFile,
      ])
      mockProcessorSearch.mockResolvedValue([])

      const result = await retrieveContextForOperation(
        defaultAgent,
        "operation_1",
        "What is policy?"
      )

      expect(result).toEqual({
        text: "",
        chunks: [],
        sources: [],
      })
      expect(mockProcessorSearch).toHaveBeenCalledWith("What is policy?")
    })

    it("allows filename fallback only for currently ready files", async () => {
      mockKnowledgeBaseFind.mockResolvedValue(defaultKnowledgeBase)
      mockKnowledgeBaseListFiles.mockResolvedValue([
        {
          _id: "file_1",
          knowledgeBaseId: "kb_123",
          filename: "policy.md",
          objectStoreKey: "obj",
          ragSourceId: "source-ready",
          status: KnowledgeBaseFileStatus.READY,
          uploadedBy: "user_1",
        } as KnowledgeBaseFile,
      ])
      mockProcessorSearch.mockResolvedValue([
        {
          source: "policy.md",
          chunkText: "Current policy",
        },
        {
          source: "old-policy.md",
          chunkText: "Old policy",
        },
      ])

      const result = await retrieveContextForOperation(
        defaultAgent,
        "operation_1",
        "What is policy?"
      )

      expect(result.text).toBe("Current policy")
      expect(result.chunks).toEqual([
        {
          source: "source-ready",
          chunkText: "Current policy",
        },
      ])
      expect(result.sources).toEqual([
        {
          sourceId: "source-ready",
          fileId: "file_1",
          filename: "policy.md",
        },
      ])
    })

    it("does not mix filename fallback metadata across knowledge bases", async () => {
      const knowledgeBaseOne: KnowledgeBase = {
        _id: "kb_1",
        name: "Knowledge Base 1",
        type: KnowledgeBaseType.GEMINI,
        config: {
          googleFileStoreId: "file-store-1",
        },
      }
      const knowledgeBaseTwo: KnowledgeBase = {
        _id: "kb_2",
        name: "Knowledge Base 2",
        type: KnowledgeBaseType.GEMINI,
        config: {
          googleFileStoreId: "file-store-2",
        },
      }
      const agent = {
        _id: "agent_1",
        operations: [
          {
            id: "operation_1",
            name: "Main operation",
            live: true,
            knowledgeBases: [knowledgeBaseOne._id, knowledgeBaseTwo._id],
          },
        ],
      } as Agent

      mockKnowledgeBaseFind.mockImplementation(async (id: string) => {
        if (id === knowledgeBaseOne._id) {
          return knowledgeBaseOne
        }
        if (id === knowledgeBaseTwo._id) {
          return knowledgeBaseTwo
        }
        return undefined
      })
      mockKnowledgeBaseListFiles.mockImplementation(async (id: string) => {
        if (id === knowledgeBaseOne._id) {
          return [
            {
              _id: "file_1",
              knowledgeBaseId: "kb_1",
              filename: "policy.md",
              objectStoreKey: "obj-1",
              ragSourceId: "source-kb-1",
              status: KnowledgeBaseFileStatus.READY,
              uploadedBy: "user_1",
            } as KnowledgeBaseFile,
          ]
        }
        return [
          {
            _id: "file_2",
            knowledgeBaseId: "kb_2",
            filename: "policy.md",
            objectStoreKey: "obj-2",
            ragSourceId: "source-kb-2",
            status: KnowledgeBaseFileStatus.READY,
            uploadedBy: "user_1",
          } as KnowledgeBaseFile,
        ]
      })
      mockProcessorSearch
        .mockResolvedValueOnce([
          {
            source: "policy.md",
            chunkText: "Policy from KB1",
          },
        ])
        .mockResolvedValueOnce([
          {
            source: "policy.md",
            chunkText: "Policy from KB2",
          },
        ])

      const result = await retrieveContextForOperation(
        agent,
        "operation_1",
        "What is policy?"
      )

      expect(result.chunks).toEqual([
        {
          source: "source-kb-1",
          chunkText: "Policy from KB1",
        },
        {
          source: "source-kb-2",
          chunkText: "Policy from KB2",
        },
      ])
      expect(result.sources).toEqual([
        {
          sourceId: "source-kb-1",
          fileId: "file_1",
          filename: "policy.md",
        },
        {
          sourceId: "source-kb-2",
          fileId: "file_2",
          filename: "policy.md",
        },
      ])
    })

    it("does not map ambiguous filename fallback within a knowledge base", async () => {
      mockKnowledgeBaseFind.mockResolvedValue(defaultKnowledgeBase)
      mockKnowledgeBaseListFiles.mockResolvedValue([
        {
          _id: "file_1",
          knowledgeBaseId: "kb_123",
          filename: "policy.md",
          objectStoreKey: "obj-1",
          ragSourceId: "source-1",
          status: KnowledgeBaseFileStatus.READY,
          uploadedBy: "user_1",
        } as KnowledgeBaseFile,
        {
          _id: "file_2",
          knowledgeBaseId: "kb_123",
          filename: "policy.md",
          objectStoreKey: "obj-2",
          ragSourceId: "source-2",
          status: KnowledgeBaseFileStatus.READY,
          uploadedBy: "user_1",
        } as KnowledgeBaseFile,
      ])
      mockProcessorSearch.mockResolvedValue([
        {
          source: "policy.md",
          chunkText: "Ambiguous policy",
        },
      ])

      const result = await retrieveContextForOperation(
        defaultAgent,
        "operation_1",
        "What is policy?"
      )

      expect(result).toEqual({
        text: "",
        chunks: [],
        sources: [],
      })
    })
  })

  describe("cleanupKnowledgeForOperation", () => {
    it("removes knowledge base files and deletes the knowledge base", async () => {
      const agent = {
        _id: "agent_1",
        _rev: "1-abc",
        name: "Support Agent",
        aiconfig: "cfg_1",
        operations: [
          {
            id: "operation_1",
            name: "Main operation",
            live: false,
            knowledgeBases: ["kb_1"],
            knowledgeSources: [],
            allowKnowledgeSourceDownload: generator.bool(),
          },
        ],
      } satisfies Agent
      const knowledgeBase = {
        _id: "kb_1",
        name: "Agent files (agent_1:operation_1)",
      } as KnowledgeBase
      const files = [
        {
          _id: "file_1",
          knowledgeBaseId: "kb_1",
          filename: "notes.txt",
        },
      ] as KnowledgeBaseFile[]

      mockAgentsGetOrThrow.mockResolvedValue(agent)
      mockKnowledgeBaseFind.mockResolvedValue(knowledgeBase)
      mockKnowledgeBaseListFiles.mockResolvedValue(files)

      await cleanupKnowledgeForOperation("agent_1", "operation_1")

      expect(mockKnowledgeBaseRemoveFile).toHaveBeenCalledWith(
        knowledgeBase,
        files[0]
      )
      expect(mockKnowledgeBaseRemove).toHaveBeenCalledWith("kb_1")
      expect(
        mockDeleteKnowledgeSourceSyncStateForOperation
      ).toHaveBeenCalledWith("agent_1", "operation_1")
      expect(mockAgentsUpdate).not.toHaveBeenCalled()
      expect(mockReconcileAgentJobs).not.toHaveBeenCalled()
    })
  })
})
