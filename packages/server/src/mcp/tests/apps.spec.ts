import TestConfiguration from "../../tests/utilities/TestConfiguration"
import { createApp } from "../tools/apps"
import sdk from "../../sdk"

describe("MCP apps", () => {
  const config = new TestConfiguration()
  beforeAll(async () => {
    await config.init()
  })
  afterAll(() => config.end())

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
