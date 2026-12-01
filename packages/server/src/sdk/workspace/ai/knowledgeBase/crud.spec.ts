const mockGet = jest.fn()
const mockRemove = jest.fn()
const mockInvalidateActiveWorkspaceGeminiStore = jest.fn()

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

import { remove } from "./crud"

describe("remove knowledge base", () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockGet.mockResolvedValue({ _id: "kb_1" })
    mockRemove.mockResolvedValue(undefined)
    mockInvalidateActiveWorkspaceGeminiStore.mockResolvedValue(undefined)
  })

  it("invalidates the removed base store", async () => {
    await remove("kb_1")

    expect(mockRemove).toHaveBeenCalledWith({ _id: "kb_1" })
    expect(mockInvalidateActiveWorkspaceGeminiStore).toHaveBeenCalledWith(
      "kb_1"
    )
  })
})
