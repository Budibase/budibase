import { describe, expect, it, vi } from "vitest"
import { buildUserEndpoints } from "./user"
import type { BaseAPIClient } from "./types"

const createClient = () => {
  const API: BaseAPIClient = {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
    invalidateCache: vi.fn(),
    getAppID: () => "app_dev_active",
  }
  return { users: buildUserEndpoints(API), API }
}

describe("workspace user permissions", () => {
  it.each(["app_dev_target", undefined])(
    "assigns a role with workspaceId %s",
    async workspaceId => {
      const { users, API } = createClient()

      await users.addUserToWorkspace(
        "user_test",
        "BASIC",
        "1-test",
        workspaceId
      )

      expect(API.post).toHaveBeenCalledExactlyOnceWith({
        url: "/api/global/users/user_test/permission/BASIC",
        body: { _rev: "1-test" },
        workspaceId,
      })
    }
  )

  it.each(["app_dev_target", undefined])(
    "removes the direct role with workspaceId %s",
    async workspaceId => {
      const { users, API } = createClient()

      await users.removeUserFromWorkspace("user_test", "1-test", workspaceId)

      expect(API.delete).toHaveBeenCalledExactlyOnceWith({
        url: "/api/global/users/user_test/permission",
        body: { _rev: "1-test" },
        workspaceId,
      })
    }
  )
})
