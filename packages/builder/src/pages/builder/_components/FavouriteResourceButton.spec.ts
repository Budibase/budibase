import { fireEvent, render, screen, waitFor } from "@testing-library/svelte"
import { beforeEach, expect, it, vi } from "vitest"
import { WorkspaceResource } from "@budibase/types"
import { API } from "@/api"
import { workspaceFavouriteStore } from "@/stores/builder"
import FavouriteResourceButton from "./FavouriteResourceButton.svelte"

vi.mock("@/api", () => ({
  API: { workspace: { create: vi.fn(), delete: vi.fn() } },
}))
vi.mock("@/stores/builder", () => ({
  workspaceFavouriteStore: { sync: vi.fn() },
}))

const resource = { resourceId: "ta_1", resourceType: WorkspaceResource.TABLE }
const favourite = { ...resource, createdBy: "us_1" }
const saved = { ...favourite, _id: "fav_1", _rev: "1-a" }

beforeEach(() => {
  vi.resetAllMocks()
})

it("toggles a favourite without opening the resource", async () => {
  const { container, rerender } = render(FavouriteResourceButton, {
    props: { favourite },
  })
  const openResource = vi.fn()
  container.addEventListener("click", openResource)
  await fireEvent.click(screen.getByLabelText("star"))
  await waitFor(() =>
    expect(workspaceFavouriteStore.sync).toHaveBeenCalledOnce()
  )
  expect(API.workspace.create).toHaveBeenCalledWith(resource)

  await rerender({ favourite: saved })
  await fireEvent.click(screen.getByLabelText("star"))
  await waitFor(() =>
    expect(workspaceFavouriteStore.sync).toHaveBeenCalledTimes(2)
  )
  expect(API.workspace.delete).toHaveBeenCalledWith("fav_1", "1-a")
  expect(openResource).not.toHaveBeenCalled()
})

it.each([
  { action: "create", initial: favourite },
  { action: "delete", initial: saved },
] as const)(
  "consumes repeated clicks during a pending $action",
  async ({ action, initial }) => {
    let finish!: () => void
    const pending = new Promise<void>(resolve => {
      finish = resolve
    })
    vi.mocked(API.workspace.create).mockImplementation(() =>
      pending.then(() => saved)
    )
    vi.mocked(API.workspace.delete).mockReturnValue(pending)
    const { container } = render(FavouriteResourceButton, {
      props: { favourite: initial },
    })
    const openResource = vi.fn()
    container.addEventListener("click", openResource)
    const star = screen.getByLabelText("star")
    await fireEvent.click(star)
    // A disabled BBUI icon passes pointer clicks through to the resource row.
    expect(star).not.toHaveClass("disabled")
    await fireEvent.click(star)
    finish()

    await waitFor(() =>
      expect(workspaceFavouriteStore.sync).toHaveBeenCalledOnce()
    )
    expect(API.workspace[action]).toHaveBeenCalledOnce()
    expect(openResource).not.toHaveBeenCalled()
  }
)
