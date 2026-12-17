import { readable } from "svelte/store"
import { afterEach, describe, expect, it, vi } from "vitest"
import { Header } from "@budibase/shared-core"
import { API, productionAPI } from "./api"

vi.mock("@/stores/builder", () => ({
  workspaceStore: readable({ appId: "app_dev_active" }),
}))

vi.mock("./stores/portal", () => ({
  auth: readable({ user: null }),
}))

describe("Builder workspace headers", () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("targets the selected workspace when duplicating", async () => {
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(Response.json({}))

    await API.duplicateApp("app_dev_selected", { name: "Copy" })

    const [url, request] = fetch.mock.calls[0]
    expect(url).toBe("/api/applications/app_dev_selected/duplicate")
    expect(request?.method).toBe("POST")
    expect(request?.headers).toHaveProperty(
      Header.WORKSPACE_ID,
      "app_dev_selected"
    )
  })

  it("targets the selected workspace when deleting", async () => {
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(Response.json({}))

    await API.deleteApp("app_dev_selected")

    const [url, request] = fetch.mock.calls[0]
    expect(url).toBe("/api/applications/app_dev_selected")
    expect(request?.method).toBe("DELETE")
    expect(request?.headers).toHaveProperty(
      Header.WORKSPACE_ID,
      "app_dev_selected"
    )
  })

  it("preserves the explicit workspace ID even on the production client", async () => {
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(Response.json({}))

    await productionAPI.duplicateApp("app_dev_selected", { name: "Copy" })

    expect(fetch.mock.calls[0][1]?.headers).toHaveProperty(
      Header.WORKSPACE_ID,
      "app_dev_selected"
    )
  })

  it("keeps the active workspace header on other workspace requests", async () => {
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(Response.json({}))

    await API.revertAppClientVersion("app_dev_active")

    expect(fetch.mock.calls[0][1]?.headers).toHaveProperty(
      Header.WORKSPACE_ID,
      "app_dev_active"
    )
  })
})
