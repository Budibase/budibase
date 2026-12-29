import TestConfiguration from "../../tests/utilities/TestConfiguration"
import { createApp } from "../tools/apps"
import sdk from "../../sdk"

describe("MCP apps", () => {
  const config = new TestConfiguration()
  beforeAll(async () => {
    await config.init()
  })
  afterAll(() => config.end())

  it("reports incomplete project assignment alongside the saved app", async () => {
    await config.doInContext(undefined, async () => {
      const projects = jest.replaceProperty(sdk, "projects", {
        ...sdk.projects,
        propagateProjectDependencyChanges: jest.fn().mockResolvedValueOnce({
          status: "incomplete",
          resourceIds: ["dependency"],
        }),
      })
      try {
        const result = await createApp({ name: "Stock", url: "/stock" })
        expect(result).toMatchObject({
          appId: expect.any(String),
          warning: expect.stringContaining("Saved"),
        })
      } finally {
        projects.restore()
      }
    })
  })

  it.each([
    { existingUrl: "/assets", url: "/assets" },
    { existingUrl: "/orders/", url: "/orders" },
    { existingUrl: "/Reports", url: "/reports" },
  ])(
    "rejects a duplicate of $existingUrl without creating another app",
    async ({ existingUrl, url }) => {
      await config.doInContext(undefined, async () => {
        await createApp({ name: url.slice(1), url: existingUrl })
        const before = await sdk.workspaceApps.fetch()
        await expect(createApp({ name: "Other", url })).rejects.toThrow(
          "already in use"
        )
        expect(await sdk.workspaceApps.fetch()).toEqual(before)
      })
    }
  )
})
