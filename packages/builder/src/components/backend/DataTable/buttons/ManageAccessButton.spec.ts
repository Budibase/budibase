import { beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen, waitFor } from "@testing-library/svelte"
import MockActionButton from "@/test/mocks/MockActionButton.svelte"
import MockAccessListItem from "@/test/mocks/MockAccessListItem.svelte"
import MockAccessPopover from "@/test/mocks/MockAccessPopover.svelte"
import MockPublicAccessDialog from "@/test/mocks/MockPublicAccessDialog.svelte"
import MockSlot from "@/test/mocks/MockSlot.svelte"
import MockIcon from "@/test/mocks/MockIcon.svelte"

const mocks = vi.hoisted(() => ({
  save: vi.fn(),
  forResourceDetailed: vi.fn(),
  getDependantsInfo: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}))

vi.mock("@budibase/bbui", async importOriginal => ({
  ...(await importOriginal<typeof import("@budibase/bbui")>()),
  ActionButton: MockActionButton,
  List: MockSlot,
  ListItem: MockAccessListItem,
  Label: MockSlot,
  Input: MockSlot,
  Select: MockSlot,
  Icon: MockIcon,
  notifications: { success: mocks.success, error: mocks.error },
}))

vi.mock("@/stores/builder", async () => {
  const { readable } = await import("svelte/store")
  const roles = ["ADMIN", "POWER", "BASIC", "PUBLIC"].map(_id => ({
    _id,
    name: _id,
    uiMetadata: { displayName: _id, description: _id },
  }))
  return {
    roles: readable(roles),
    permissions: {
      save: mocks.save,
      forResourceDetailed: mocks.forResourceDetailed,
      getDependantsInfo: mocks.getDependantsInfo,
    },
  }
})

vi.mock("@/components/common/DetailPopover.svelte", () => ({
  default: MockAccessPopover,
}))
vi.mock("@/components/common/ConfirmDialog.svelte", () => ({
  default: MockPublicAccessDialog,
}))

import ManageAccessButtonHarness from "./ManageAccessButtonHarness.svelte"

describe("table public access warnings", () => {
  let readRole: string
  let writeRole: string

  beforeEach(() => {
    vi.clearAllMocks()
    readRole = "BASIC"
    writeRole = "BASIC"
    mocks.forResourceDetailed.mockImplementation(async () => ({
      permissions: {
        read: { role: readRole, permissionType: "EXPLICIT" },
        write: { role: writeRole, permissionType: "EXPLICIT" },
      },
      excludedRoles: [],
    }))
    mocks.getDependantsInfo.mockResolvedValue({ resourceByType: {} })
    mocks.save.mockImplementation(async ({ level, role }) => {
      if (level === "read") readRole = role
      if (level === "write") writeRole = role
    })
  })

  it("requires Yes before saving Public and warns until the table is restricted", async () => {
    render(ManageAccessButtonHarness, { resourceId: "table_1" })
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Access: BASIC" })
      ).toBeInTheDocument()
    )

    await fireEvent.click(screen.getByRole("button", { name: "PUBLIC" }))
    expect(screen.getByRole("dialog")).toBeInTheDocument()
    expect(screen.getByRole("dialog")).toHaveTextContent(
      "Making this table public gives everyone access to read and write to its rows, regardless of how its used in an app."
    )
    expect(screen.getByRole("dialog")).toHaveTextContent(
      "Learn how to avoid public table access in our using public tables guide"
    )
    expect(
      screen.getByRole("link", { name: "using public tables guide" })
    ).toHaveAttribute(
      "href",
      "https://docs.budibase.com/docs/using-public-tables"
    )
    expect(mocks.save).not.toHaveBeenCalled()
    await fireEvent.click(
      screen.getByRole("button", { name: "Keep restricted" })
    )
    expect(mocks.save).not.toHaveBeenCalled()

    await fireEvent.click(screen.getByRole("button", { name: "PUBLIC" }))
    await fireEvent.click(
      screen.getByRole("button", { name: "Yes, make public" })
    )
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(2))
    expect(mocks.save).toHaveBeenNthCalledWith(1, {
      level: "read",
      role: "PUBLIC",
      resource: "table_1",
    })
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        "This table is public. Anyone can read and change its rows, even outside your app."
      )
    )
    expect(
      screen.getByRole("link", { name: "Using public tables guide ↗" })
    ).toHaveAttribute(
      "href",
      "https://docs.budibase.com/docs/using-public-tables"
    )

    await fireEvent.click(screen.getByRole("button", { name: "BASIC" }))
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(4))
    await waitFor(() =>
      expect(screen.queryByRole("status")).not.toBeInTheDocument()
    )
  })

  it("warns for a table that was already public", async () => {
    readRole = "PUBLIC"
    writeRole = "PUBLIC"
    render(ManageAccessButtonHarness, { resourceId: "table_1" })
    await waitFor(() => expect(screen.getByRole("status")).toBeInTheDocument())
    expect(screen.getByRole("status")).toHaveTextContent(
      "This table is public. Anyone can read and change its rows, even outside your app."
    )
  })

  it("leaves public views available without the table warning", async () => {
    render(ManageAccessButtonHarness, {
      resourceId: "view_1",
      warnAboutPublicUse: false,
    })
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Access: BASIC" })
      ).toBeInTheDocument()
    )

    await fireEvent.click(screen.getByRole("button", { name: "PUBLIC" }))
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(2))
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    expect(screen.queryByRole("status")).not.toBeInTheDocument()
  })
})
