import TestConfiguration from "../../tests/utilities/TestConfiguration"
import { createApp } from "../tools/apps"
import { inspectWorkspace } from "../tools/workspace"

describe("MCP apps", () => {
  const config = new TestConfiguration()
  beforeAll(async () => {
    await config.init()
  })
  afterAll(() => config.end())

  it("rejects a duplicate app URL without creating another app", async () => {
    await config.doInContext(undefined, async () => {
      const url = "/assets"
      await createApp({ name: "Assets", url })
      const before = await inspectWorkspace()
      await expect(createApp({ name: "Other", url })).rejects.toThrow(
        "already in use"
      )
      expect((await inspectWorkspace()).apps).toEqual(before.apps)
    })
  })
})
