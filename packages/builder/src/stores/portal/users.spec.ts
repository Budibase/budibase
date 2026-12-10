import { describe, expect, it, vi } from "vitest"
import { Constants } from "@budibase/frontend-core"
import { licensing } from "."
import { users } from "./users"

vi.mock("@/api", () => ({
  API: { inviteUserToWorkspace: vi.fn().mockResolvedValue({}) },
}))

vi.mock(".", () => ({
  licensing: { setQuotaUsage: vi.fn() },
}))

describe("workspace invitations", () => {
  it("refreshes creator quota usage after a direct creator assignment", async () => {
    await users.inviteToWorkspace({
      userId: "us_creator",
      role: Constants.Roles.CREATOR,
      groupIds: [],
      promoteToAdmin: false,
      sendEmail: true,
    })

    expect(licensing.setQuotaUsage).toHaveBeenCalledOnce()
  })
})
