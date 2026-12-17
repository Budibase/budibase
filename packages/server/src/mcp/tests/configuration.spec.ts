import { withEnv } from "@budibase/backend-core"
import { findMcpWorkspaceBinding } from "../configuration"

describe("MCP workspace configuration", () => {
  const environment = {
    SELF_HOSTED: false,
    PLATFORM_URL: "https://example.com",
  }
  it("honours a global disable flag", () => {
    withEnv(
      {
        ...environment,
        TENANT_FEATURE_FLAGS: "alpha:MCP=app_dev_alpha_1,*:!MCP",
      },
      () => {
        expect(findMcpWorkspaceBinding("alpha.example.com")).toBeUndefined()
      }
    )
  })

  it.each([
    "",
    "*:MCP=app_dev_alpha_1",
    "alpha:MCP=app_alpha_1",
    "alpha:MCP=app_dev_alpha_1:!MCP=app_dev_alpha_1",
    "alpha:MCP=app_dev_alpha_1,*:!MCP=app_dev_alpha_1",
    "alpha:MCP=app_dev_alpha_1:!MCP",
    "alpha:MCP=app_dev_beta_1",
    "alpha:MCP=app_dev_alpha_1:MCP=app_dev_alpha_1",
    "alpha:MCP=app_dev_alpha_1:MCP=app_dev_alpha_2",
    "alpha:MCP=invalid,alpha:MCP=app_dev_alpha_1",
  ])("isolates beta from invalid or disabled alpha flags %s", flags => {
    const TENANT_FEATURE_FLAGS = [flags, "beta:MCP=app_dev_beta_2"]
      .filter(Boolean)
      .join(",")
    withEnv({ ...environment, TENANT_FEATURE_FLAGS }, () => {
      expect(findMcpWorkspaceBinding("alpha.example.com")).toBeUndefined()
      expect(findMcpWorkspaceBinding("BETA.example.com:10000")).toEqual({
        tenantId: "beta",
        workspaceId: "app_dev_beta_2",
      })
    })
  })
})
