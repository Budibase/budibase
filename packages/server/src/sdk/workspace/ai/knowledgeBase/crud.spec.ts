const mockGet = jest.fn()
const mockRemove = jest.fn()
const mockInvalidateActiveWorkspaceGeminiStore = jest.fn()
const mockSyncKeyVectorStores = jest.fn()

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

jest.mock("./workspaceStore", () => ({
  invalidateActiveWorkspaceGeminiStore: (...args: any[]) =>
    mockInvalidateActiveWorkspaceGeminiStore(...args),
}))

jest.mock("../configs/litellm", () => ({
  syncKeyVectorStores: (...args: any[]) => mockSyncKeyVectorStores(...args),
}))

import { remove } from "./crud"

describe("remove knowledge base", () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockGet.mockResolvedValue({ _id: "kb_1" })
    mockRemove.mockResolvedValue(undefined)
    mockInvalidateActiveWorkspaceGeminiStore.mockResolvedValue(undefined)
    mockSyncKeyVectorStores.mockResolvedValue(undefined)
  })

  it("invalidates only the removed base and refreshes permissions even without a runtime store", async () => {
    await remove("kb_1")

    expect(mockRemove).toHaveBeenCalledWith({ _id: "kb_1" })
    expect(mockInvalidateActiveWorkspaceGeminiStore).toHaveBeenCalledWith(
      "kb_1"
    )
    expect(mockSyncKeyVectorStores).toHaveBeenCalledTimes(1)
    expect(mockSyncKeyVectorStores.mock.invocationCallOrder[0]).toBeGreaterThan(
      mockInvalidateActiveWorkspaceGeminiStore.mock.invocationCallOrder[0]
    )
  })
})
