import { withEnv } from "@budibase/backend-core"
import {
  findMcpWorkspaceBinding,
  getMcpWorkspaceBindings,
} from "../configuration"

describe("MCP workspace configuration", () => {
  const environment = {
    SELF_HOSTED: false,
    PLATFORM_URL: "https://example.com",
  }
  const resolveBindings = (flags: string) =>
    withEnv(
      { ...environment, TENANT_FEATURE_FLAGS: flags },
      getMcpWorkspaceBindings
    )

  it.each([
    "",
    "*:MCP=app_dev_alpha_1",
    "alpha:MCP=app_alpha_1",
    "alpha:MCP=app_dev_alpha_1,*:!MCP",
  ])("returns no bindings for '%s'", flags => {
    expect(resolveBindings(flags)).toEqual([])
  })

  it.each([
    "alpha:MCP=app_dev_alpha_1:!MCP",
    "alpha:MCP=app_dev_beta_1",
    "alpha:MCP=app_dev_alpha_1:MCP=app_dev_alpha_1",
    "alpha:MCP=app_dev_alpha_1:MCP=app_dev_alpha_2",
    "alpha:MCP=invalid,alpha:MCP=app_dev_alpha_1",
  ])("keeps beta enabled when alpha has '%s'", flags => {
    expect(resolveBindings(`${flags},beta:MCP=app_dev_beta_2`)).toEqual([
      { tenantId: "beta", workspaceId: "app_dev_beta_2" },
    ])
  })

  it("matches tenant hosts regardless of case and port", () => {
    const binding = { tenantId: "alpha", workspaceId: "app_dev_alpha_1" }
    const match = withEnv(environment, () =>
      findMcpWorkspaceBinding({
        bindings: [binding],
        host: "ALPHA.example.com:10000",
      })
    )
    expect(match).toEqual(binding)
  })
})
