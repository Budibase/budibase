import { fireEvent, render, screen, waitFor } from "@testing-library/svelte"
import { readable } from "svelte/store"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { Context } from "@budibase/bbui"
import { builderStore } from "@/stores/builder"
import GetStarted from "../../../get-started/index.svelte"
import CreateWorkspaceModal from "./CreateWorkspaceModal.svelte"

const { createApp, goto, load } = vi.hoisted(() => ({
  createApp: vi.fn(),
  goto: vi.fn(),
  load: vi.fn(),
}))

vi.mock("@roxi/routify", () => ({ goto: readable(goto) }))
vi.mock("@/api", () => ({ API: { createApp, fetchAppPackage: vi.fn() } }))
vi.mock("@/helpers", () => ({
  lowercase: (value: string) => value.toLowerCase(),
}))
vi.mock("@/stores/builder", () => ({
  initialise: vi.fn(),
  builderStore: { appCreated: vi.fn() },
  reset: vi.fn(),
}))
vi.mock("@/stores/portal", () => ({
  auth: readable({
    user: {
      firstName: "Chris",
      builder: { creator: true, allWorkspaces: true },
    },
  }),
  workspacesStore: readable({ apps: [{ name: "Existing", url: "/existing" }] }),
}))
vi.mock("@/stores/portal/auth", () => ({
  auth: readable({ user: { builder: { creator: true, allWorkspaces: true } } }),
}))
vi.mock("@/stores/portal/workspaces", () => ({ workspacesStore: { load } }))

const workspace = { appId: "app_dev_new", instance: { _id: "app_dev_new" } }
const context = new Map([[Context.Modal, { hide: vi.fn(), cancel: vi.fn() }]])
const confirm = () => screen.getByRole("button", { name: "Create workspace" })

describe("CreateWorkspaceModal", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    createApp.mockResolvedValue(workspace)
  })

  it("validates the name and redirects to the created workspace", async () => {
    render(CreateWorkspaceModal, { context })
    const input = screen.getByRole("textbox")
    await waitFor(() => expect(confirm()).toBeEnabled())
    await fireEvent.input(input, { target: { value: "Existing" } })
    await waitFor(() => expect(confirm()).toBeDisabled())
    await fireEvent.input(input, { target: { value: "Team Space" } })
    await waitFor(() => expect(confirm()).toBeEnabled())
    await fireEvent.click(confirm())
    await waitFor(() =>
      expect(goto).toHaveBeenCalledWith("/builder/workspace/app_dev_new/home")
    )
    expect(createApp.mock.calls[0][0].get("url")).toBe("/team-space")
  })

  it("hands creation back to onboarding without redirecting", async () => {
    const onCreated = vi.fn()
    render(CreateWorkspaceModal, {
      context,
      props: { redirectOnCreate: false, onCreated },
    })
    await waitFor(() => expect(confirm()).toBeEnabled())
    await fireEvent.click(confirm())
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith(workspace))
    expect(goto).not.toHaveBeenCalled()
  })

  it("opens the created workspace with a full reload if onboarding cannot refresh the list", async () => {
    const assign = vi.fn()
    vi.stubGlobal("location", { assign })
    try {
      load.mockRejectedValueOnce(new Error("Workspace list unavailable"))
      const { container } = render(GetStarted)
      container.classList.add("modal-container")
      await fireEvent.click(screen.getByRole("button", { name: "Lets go!" }))
      await waitFor(() => expect(confirm()).toBeEnabled())
      await fireEvent.click(confirm())

      await waitFor(() =>
        expect(assign).toHaveBeenCalledWith(
          "/builder/workspace/app_dev_new/home"
        )
      )
      expect(createApp).toHaveBeenCalledOnce()
      expect(builderStore.appCreated).not.toHaveBeenCalledWith(false)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it("requires a file and an export password for encrypted imports", async () => {
    const { container } = render(CreateWorkspaceModal, { context })
    await fireEvent.click(screen.getByText("Import workspace"))
    expect(confirm()).toBeDisabled()
    const file = new File(["archive"], "backup.enc.tar.gz")
    await fireEvent.change(container.querySelector('input[type="file"]')!, {
      target: { files: [file] },
    })
    await waitFor(() => expect(confirm()).toBeEnabled())
    await fireEvent.click(confirm())
    const submit = await screen.findByRole("button", {
      name: "Import workspace",
    })
    expect(submit).toBeDisabled()
    await fireEvent.input(container.querySelector('input[type="password"]')!, {
      target: { value: "test-password" },
    })
    await waitFor(() => expect(submit).toBeEnabled())
    await fireEvent.click(submit)
    await waitFor(() => expect(createApp).toHaveBeenCalledOnce())
    expect(createApp.mock.calls[0][0].get("encryptionPassword")).toBe(
      "test-password"
    )
  })
})
