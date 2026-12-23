import { render, screen } from "@testing-library/svelte"
import { describe, expect, it, vi } from "vitest"
import { Constants } from "@budibase/frontend-core"
import RoleTableRenderer from "./RoleTableRenderer.svelte"
import WorkspaceRoleTableRenderer from "./WorkspaceRoleTableRenderer.svelte"

vi.mock("@/stores/portal/users", () => ({
  users: { getUserRole: () => Constants.BudibaseRoles.AppUser },
}))
vi.mock("@/stores/builder", async () => {
  const { readable } = await import("svelte/store")
  return {
    roles: readable([
      {
        _id: "role_1",
        uiMetadata: { displayName: "Invoice reviewer", color: "#333" },
      },
    ]),
  }
})
vi.mock("@/stores/builder/workspace", async () => {
  const { readable } = await import("svelte/store")
  return { workspaceStore: readable({ appId: "app_dev_finance" }) }
})

describe("Workspace access in People", () => {
  it("shows group editing alongside a lower direct grant", () => {
    render(RoleTableRenderer, {
      props: {
        row: {
          email: "member@example.com",
          workspaceAccess: {
            direct: Constants.Roles.BASIC,
            groups: [{ name: "Finance", role: Constants.Roles.CREATOR }],
          },
        },
      },
    })
    expect(
      screen.getByText("Can edit via group · Direct Basic")
    ).toHaveAttribute("title", expect.stringContaining("Finance · Can edit"))
  })

  it("flags incomplete membership without claiming that access was removed", () => {
    render(RoleTableRenderer, {
      props: {
        row: {
          email: "member@example.com",
          workspaceAccess: { groups: [], groupsMissing: true },
        },
      },
    })
    expect(screen.getByText(/Group details incomplete/)).toBeInTheDocument()
  })

  it("uses a custom role name only for the matching workspace", async () => {
    const { rerender } = render(WorkspaceRoleTableRenderer, {
      props: { value: "role_1", row: { prodAppId: "app_finance" } },
    })
    expect(screen.getByText(/Invoice reviewer/)).toBeInTheDocument()
    await rerender({ value: "role_1", row: { prodAppId: "app_sales" } })
    expect(screen.queryByText(/Invoice reviewer/)).not.toBeInTheDocument()
    expect(screen.getByText("Custom app role")).toHaveAttribute(
      "title",
      "role_1"
    )
  })
})
