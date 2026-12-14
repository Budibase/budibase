import { afterEach, expect, it, vi } from "vitest"
import { get } from "svelte/store"
import { componentStore, initialise, workspaceStore } from "@/stores/builder"
import { generateAppPackage } from "./fixtures"

afterEach(() => {
  vi.restoreAllMocks()
  workspaceStore.reset()
})

it("reports a failure when the workspace is still current", async () => {
  vi.spyOn(workspaceStore, "syncWorkspaceRoutes").mockResolvedValueOnce()
  const error = new Error("Could not load components")
  vi.spyOn(componentStore, "refreshDefinitions").mockRejectedValueOnce(error)

  await expect(initialise(generateAppPackage({}))).rejects.toBe(error)
})

it("waits for outstanding writes after one request fails before switching workspaces", async () => {
  const started = Promise.withResolvers()
  const routes = Promise.withResolvers()
  const writes = []
  vi.spyOn(workspaceStore, "syncWorkspaceRoutes").mockImplementationOnce(
    async () => {
      started.resolve()
      await routes.promise
      writes.push("origin")
    }
  )
  vi.spyOn(componentStore, "refreshDefinitions").mockRejectedValueOnce(
    new Error("Could not load components")
  )

  const origin = initialise(generateAppPackage({ name: "Origin" }))
  await started.promise
  workspaceStore.reset()
  const destination = workspaceStore.initialisePackage({
    pkg: generateAppPackage({ name: "Destination" }),
    load: async () => {
      writes.push("destination")
    },
  })
  setTimeout(routes.resolve, 0)

  expect(await origin).toBe(false)
  expect(await destination).toBe(true)
  expect(writes).toEqual(["origin", "destination"])
  expect(get(workspaceStore).name).toBe("Destination")
})
