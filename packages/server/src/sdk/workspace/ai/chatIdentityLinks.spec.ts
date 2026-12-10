import { AgentChannelProvider } from "@budibase/types"
import WorkspaceFixture from "../../../tests/utilities/WorkspaceFixture"
import {
  deleteChatIdentityLink,
  getChatIdentityLink,
  upsertChatIdentityLink,
} from "./chatIdentityLinks"

describe("chatIdentityLinks", () => {
  const workspace = new WorkspaceFixture()
  const linkInput = {
    provider: AgentChannelProvider.SLACK as const,
    externalUserId: "external-user-1",
    teamId: "team-1",
  }

  beforeEach(async () => {
    await workspace.create()
  })

  afterEach(workspace.destroy)

  it("reuses links across workspaces", async () => {
    const user = await workspace.seedUser()
    const otherWorkspace = new WorkspaceFixture()
    try {
      await otherWorkspace.create({ tenantId: workspace.getTenantId() })
      const saved = await workspace.doInProd(() =>
        upsertChatIdentityLink({
          ...linkInput,
          globalUserId: user._id,
          linkedBy: user._id,
        })
      )
      const link = await otherWorkspace.doInProd(() =>
        getChatIdentityLink(linkInput)
      )

      expect(link?._id).toEqual(saved._id)
      expect(link?.globalUserId).toEqual(user._id)
    } finally {
      await otherWorkspace.destroy()
    }
  })

  it("deletes a stored identity link", async () => {
    const user = await workspace.seedUser()
    await workspace.doInProd(async () => {
      await upsertChatIdentityLink({
        ...linkInput,
        globalUserId: user._id,
        linkedBy: user._id,
      })

      const deleted = await deleteChatIdentityLink(linkInput)
      const remaining = await getChatIdentityLink(linkInput)

      expect(deleted).toEqual(true)
      expect(remaining).toBeUndefined()
    })
  })
})
