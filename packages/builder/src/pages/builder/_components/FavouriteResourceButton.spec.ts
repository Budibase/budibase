import { fireEvent, render, screen, waitFor } from "@testing-library/svelte"
import { expect, it, vi } from "vitest"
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

it("toggles a favourite without opening the resource", async () => {
  const resource = { resourceId: "ta_1", resourceType: WorkspaceResource.TABLE }
  const favourite = { ...resource, createdBy: "us_1" }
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

  await rerender({ favourite: { ...favourite, _id: "fav_1", _rev: "1-a" } })
  await fireEvent.click(screen.getByLabelText("star"))
  await waitFor(() =>
    expect(workspaceFavouriteStore.sync).toHaveBeenCalledTimes(2)
  )
  expect(API.workspace.delete).toHaveBeenCalledWith("fav_1", "1-a")
  expect(openResource).not.toHaveBeenCalled()
})
