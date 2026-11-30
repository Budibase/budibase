import { AgentKnowledgeSourceType } from "@budibase/types"

const mockFetchAgents = jest.fn()
const mockFetchKnowledgeBases = jest.fn()
const mockReconcileWorkspaceGeminiStores = jest.fn()
const mockEnqueueAgentJobs = jest.fn()

jest.mock("../agents/crud", () => ({
  fetch: () => mockFetchAgents(),
}))

jest.mock("./crud", () => ({
  fetch: () => mockFetchKnowledgeBases(),
}))

jest.mock("../rag/sources/knowledgeSourceSyncQueue", () => ({
  enqueueAgentJobs: (...args: any[]) => mockEnqueueAgentJobs(...args),
}))

jest.mock("./files", () => ({
  listKnowledgeBaseFiles: jest.fn(),
  removeKnowledgeBaseFile: jest.fn(),
}))

jest.mock("./workspaceStore", () => ({
  reconcileWorkspaceGeminiStores: (...args: any[]) =>
    mockReconcileWorkspaceGeminiStores(...args),
}))

import { publishWorkspaceKnowledge } from "./publish"

describe("workspace knowledge publish", () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockFetchKnowledgeBases.mockResolvedValue([])
    mockReconcileWorkspaceGeminiStores.mockResolvedValue(undefined)
    mockEnqueueAgentJobs.mockResolvedValue(undefined)
  })

  it("queues the normal SharePoint sync after publishing the copied files", async () => {
    mockFetchAgents.mockResolvedValue([
      {
        _id: "agent_1",
        operations: [
          {
            id: "operation_1",
            knowledgeSources: [
              {
                id: "source_1",
                type: AgentKnowledgeSourceType.SHAREPOINT,
                config: { site: { id: "site_1" } },
              },
            ],
          },
        ],
      },
    ])

    await publishWorkspaceKnowledge()

    expect(mockReconcileWorkspaceGeminiStores).toHaveBeenCalledWith({
      knowledgeBases: [],
      includeProcessingFiles: true,
    })
    expect(mockEnqueueAgentJobs).toHaveBeenCalledWith(
      "agent_1",
      AgentKnowledgeSourceType.SHAREPOINT,
      ["source_1"]
    )
    expect(
      mockReconcileWorkspaceGeminiStores.mock.invocationCallOrder[0]
    ).toBeLessThan(mockEnqueueAgentJobs.mock.invocationCallOrder[0])
  })
})
