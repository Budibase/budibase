import { beforeEach, describe, expect, it, vi } from "vitest"
import { notifications } from "@budibase/bbui"
import { projectsStore } from "@/stores/portal"
import { saveProjectAssignment } from "./assignments"

vi.mock("@budibase/bbui", () => ({
  notifications: { success: vi.fn(), warning: vi.fn() },
}))

vi.mock("@/stores/portal", () => ({
  projectsStore: { updateAssignment: vi.fn() },
}))

const selection = {
  resourceRev: "1-rev",
  projectIds: ["project_1"],
}
const response = {
  resourceId: "workspace_app_1",
  resourceRev: "2-rev",
  projectIds: selection.projectIds,
}

describe("saveProjectAssignment", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("reports success when membership is saved", async () => {
    vi.mocked(projectsStore.updateAssignment).mockResolvedValue(response)

    await saveProjectAssignment({ resourceId: response.resourceId, selection })

    expect(notifications.success).toHaveBeenCalledWith(
      "Projects updated successfully"
    )
    expect(notifications.warning).not.toHaveBeenCalled()
  })
})
