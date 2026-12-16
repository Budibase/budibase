import TestConfiguration from "../../tests/utilities/TestConfiguration"
import { createApp } from "../tools/apps"
import { inspectWorkspace } from "../tools/workspace"

describe("MCP apps", () => {
  const config = new TestConfiguration()
  beforeAll(async () => {
    await config.init()
  })
  afterAll(() => config.end())

  it.each([
    { existingUrl: "/assets", url: "/assets" },
    { existingUrl: "/orders/", url: "/orders" },
  ])(
    "rejects a duplicate of $existingUrl without creating another app",
    async ({ existingUrl, url }) => {
      await config.doInContext(undefined, async () => {
        await createApp({ name: url.slice(1), url: existingUrl })
        const before = await inspectWorkspace()
        await expect(createApp({ name: "Other", url })).rejects.toThrow(
          "already in use"
        )
        expect((await inspectWorkspace()).apps).toEqual(before.apps)
      })
    }
  )
})
