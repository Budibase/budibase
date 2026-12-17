import { beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen, waitFor } from "@testing-library/svelte"
import { SourceName, type Query } from "@budibase/types"
import type { Writable } from "svelte/store"
import { datasources } from "@/stores/builder"
import MockPublicAccessDialog from "@/test/mocks/MockPublicAccessDialog.svelte"
import MockPublicRoleSelect from "@/test/mocks/MockPublicRoleSelect.svelte"
import MockIcon from "@/test/mocks/MockIcon.svelte"

const mocks = vi.hoisted(() => ({
  save: vi.fn(),
  forResource: vi.fn(),
  error: vi.fn(),
}))

vi.mock("@budibase/bbui", async importOriginal => ({
  ...(await importOriginal<typeof import("@budibase/bbui")>()),
  Label: MockIcon,
  Icon: MockIcon,
  notifications: { error: mocks.error },
}))

vi.mock("@/stores/builder", async () => {
  const { writable } = await import("svelte/store")
  return {
    datasources: writable({ list: [] }),
    permissions: { save: mocks.save, forResource: mocks.forResource },
  }
})

vi.mock("@/components/design/settings/controls/RoleSelect.svelte", () => ({
  default: MockPublicRoleSelect,
}))
vi.mock("@/components/common/ConfirmDialog.svelte", () => ({
  default: MockPublicAccessDialog,
}))

import AccessLevelSelect from "./AccessLevelSelect.svelte"

const query = {
  _id: "query_1",
  datasourceId: "datasource_1",
} as Query
const mockDatasources = datasources as unknown as Writable<{
  list: { _id: string; source: SourceName }[]
}>

describe("query public access warnings", () => {
  let readRole: string
  let writeRole: string

  beforeEach(() => {
    vi.clearAllMocks()
    readRole = "BASIC"
    writeRole = "BASIC"
    mockDatasources.set({ list: [] })
    mocks.forResource.mockImplementation(async () => ({
      read: { role: readRole },
      write: { role: writeRole },
    }))
    mocks.save.mockImplementation(async ({ level, role }) => {
      if (level === "read") readRole = role
      if (level === "write") writeRole = role
    })
  })

  it("requires Yes before saving Public and keeps the warning visible until restricted", async () => {
    render(AccessLevelSelect, { query, label: "Access" })
    await waitFor(() =>
      expect(screen.getByTestId("selected-role")).toHaveTextContent("BASIC")
    )

    await fireEvent.click(screen.getByRole("button", { name: "Public" }))
    expect(screen.getByRole("dialog")).toBeInTheDocument()
    expect(screen.getByRole("dialog")).toHaveTextContent(
      "Making this query public lets anyone run it."
    )
    expect(mocks.save).not.toHaveBeenCalled()
    await fireEvent.click(
      screen.getByRole("button", { name: "Keep restricted" })
    )
    expect(mocks.save).not.toHaveBeenCalled()
    expect(screen.getByTestId("selected-role")).toHaveTextContent("BASIC")

    await fireEvent.click(screen.getByRole("button", { name: "Public" }))
    await fireEvent.click(
      screen.getByRole("button", { name: "Yes, make public" })
    )
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(2))
    expect(mocks.save).toHaveBeenNthCalledWith(1, {
      level: "read",
      role: "PUBLIC",
      resource: query._id,
    })
    expect(screen.getByRole("status")).toHaveTextContent(
      "Public access is risky"
    )
    expect(screen.getByRole("status")).toHaveAccessibleName(
      "Public query: anyone can run it"
    )

    await fireEvent.click(screen.getByRole("button", { name: "Basic" }))
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(4))
    await waitFor(() =>
      expect(screen.queryByRole("status")).not.toBeInTheDocument()
    )
  })

  it("warns for an existing public MongoDB query", async () => {
    readRole = "PUBLIC"
    writeRole = "PUBLIC"
    mockDatasources.set({
      list: [{ _id: "datasource_1", source: SourceName.MONGODB }],
    })

    render(AccessLevelSelect, { query, label: "Access" })
    await waitFor(() => expect(screen.getByRole("status")).toBeInTheDocument())
    expect(screen.getByTestId("selected-role")).toHaveTextContent(
      "Public (existing)"
    )
    expect(
      screen.queryByRole("button", { name: "Public" })
    ).not.toBeInTheDocument()
  })

  it("restores the saved public role when a restriction fails", async () => {
    readRole = "PUBLIC"
    writeRole = "PUBLIC"
    mocks.save.mockRejectedValueOnce(new Error("Save failed"))

    render(AccessLevelSelect, { query, label: "Access" })
    await waitFor(() => expect(screen.getByRole("status")).toBeInTheDocument())
    await fireEvent.click(screen.getByRole("button", { name: "Basic" }))

    await waitFor(() =>
      expect(mocks.error).toHaveBeenCalledWith("Error updating role")
    )
    expect(screen.getByTestId("selected-role")).toHaveTextContent("PUBLIC")
    expect(screen.getByRole("status")).toBeInTheDocument()
  })
})
