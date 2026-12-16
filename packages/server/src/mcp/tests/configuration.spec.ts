import { withEnv } from "@budibase/backend-core"
import { getMcpWorkspaceBindings } from "../configuration"

describe("MCP workspace configuration", () => {
  it.each([
    { flags: "", expected: [] },
    { flags: "alpha:MCP=app_dev_alpha_1,*:!MCP", expected: [] },
    { flags: "alpha:MCP=app_dev_beta_1", expected: [] },
    {
      flags: "alpha:MCP=app_dev_alpha_1:MCP=app_dev_alpha_2",
      expected: [],
    },
    {
      flags: "alpha:MCP=app_dev_alpha_1:!MCP,beta:MCP=app_dev_beta_2",
      expected: [{ tenantId: "beta", workspaceId: "app_dev_beta_2" }],
    },
    {
      flags: "alpha:MCP=app_dev_alpha_1,beta:MCP=app_dev_alpha_2",
      expected: [{ tenantId: "alpha", workspaceId: "app_dev_alpha_1" }],
    },
    {
      flags:
        "alpha:MCP=invalid,alpha:MCP=app_dev_alpha_1,beta:MCP=app_dev_beta_2",
      expected: [{ tenantId: "beta", workspaceId: "app_dev_beta_2" }],
    },
  ])("resolves deployment flags '$flags'", async ({ flags, expected }) => {
    await withEnv(
      {
        SELF_HOSTED: false,
        PLATFORM_URL: "https://example.com",
        TENANT_FEATURE_FLAGS: flags,
      },
      async () => {
        expect(getMcpWorkspaceBindings()).toEqual(expected)
      }
    )
  })
})
