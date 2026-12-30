import * as db from "../../db"
import type { ContextUser, User } from "@budibase/types"

db.init()
mockAuthWithNoCookie()
mockWorker()
mockUserGroups()

function mockWorker() {
  jest.mock("../../utilities/workerRequests", () => ({
    getGlobalSelf: () => {
      return {
        _id: "us_uuid1",
        roles: {
          app_test: "BASIC",
        },
        roleId: "BASIC",
      }
    },
  }))
}

function mockReset() {
  jest.resetModules()
  mockWorker()
}

function mockUserGroups() {
  jest.mock("@budibase/pro", () => ({
    groups: {
      getGroupRoleId: () => {
        return "BASIC"
      },
    },
  }))
}

function mockAuthWithNoCookie() {
  jest.resetModules()
  mockWorker()
  jest.mock("@budibase/backend-core", () => {
    const core = jest.requireActual("@budibase/backend-core")
    return {
      ...core,
      db: {
        ...core.db,
        dbExists: () => true,
      },
      cache: {
        user: {
          getUser: async () => {
            return {
              _id: "us_uuid1",
            }
          },
        },
      },
      utils: {
        getWorkspaceIdFromCtx: jest.fn(),
        setCookie: jest.fn(),
        getCookie: jest.fn(),
      },
    }
  })
}

function mockAuthWithCookie() {
  jest.resetModules()
  mockWorker()
  jest.mock("@budibase/backend-core", () => {
    const core = jest.requireActual("@budibase/backend-core")
    return {
      ...core,
      db: {
        ...core.db,
        dbExists: () => true,
      },
      utils: {
        getWorkspaceIdFromCtx: () => {
          return "app_test"
        },
        setCookie: jest.fn(),
        clearCookie: jest.fn(),
        getCookie: () => ({ appId: "app_different", roleId: "PUBLIC" }),
      },
      cache: {
        user: {
          getUser: async () => {
            return {
              _id: "us_uuid1",
            }
          },
        },
      },
    }
  })
}

function mockWorkspaceRequest({
  workspaceId = "app_dev_test",
  user = { _id: "us_uuid1", roleId: "BASIC" },
  groupBuilderAppIds = [],
}: {
  workspaceId?: string
  user?: Partial<User & ContextUser>
  groupBuilderAppIds?: string[]
} = {}) {
  jest.resetModules()
  jest.doMock("@budibase/backend-core", () => {
    const core = jest.requireActual("@budibase/backend-core")
    return {
      ...core,
      db: {
        ...core.db,
        dbExists: () => true,
      },
      cache: {
        user: {
          getUser: async () => user,
        },
      },
      utils: {
        ...core.utils,
        getWorkspaceIdFromCtx: () => workspaceId,
      },
    }
  })
  jest.doMock("@budibase/pro", () => ({
    groups: {
      getBulk: async () => [],
      getGroupBuilderAppIds: async () => groupBuilderAppIds,
      getGroupRoleId: async () => "BASIC",
    },
  }))
}

class TestConfiguration {
  next: jest.MockedFunction<any>
  throw: jest.MockedFunction<any>
  ctx: any

  constructor() {
    this.next = jest.fn()
    this.throw = jest.fn()

    this.ctx = {
      state: {},
      next: this.next,
      throw: this.throw,
      redirect: jest.fn(),
      request: {
        body: {},
        headers: {},
      },
      headers: {},
      path: "",
      cookies: {
        set: jest.fn(),
      },
    }
  }

  setUser() {
    this.ctx.user = {
      userId: "us_uuid1",
      _id: "us_uuid1",
    }
  }

  executeMiddleware() {
    // import as late as possible for mocks
    jest.resetModules()
    require("../../db").init()
    const currentWorkspaceMiddleware =
      require("../currentWorkspace").currentWorkspaceMiddleware
    return currentWorkspaceMiddleware(this.ctx, this.next)
  }
}

describe("Current workspace middleware", () => {
  let config: TestConfiguration

  beforeEach(() => {
    config = new TestConfiguration()
  })

  afterEach(() => {
    jest.clearAllMocks()
  })

  describe("test having no cookies or app ID", () => {
    it("should be able to proceed with nothing setup", async () => {
      await config.executeMiddleware()
      expect(config.next).toHaveBeenCalled()
    })

    it("rejects an embed session on a request without an app", async () => {
      config.ctx.state.embedSSOWorkspaceId = "app_test"
      await config.executeMiddleware()
      expect(config.throw).toHaveBeenCalledWith(
        403,
        "Embed SSO session is restricted to its application"
      )
      expect(config.next).not.toHaveBeenCalled()
    })
  })

  describe("check get public for app when not logged in", () => {
    it("should be able to proceed with no login, but cookies configured", async () => {
      mockAuthWithCookie()
      await config.executeMiddleware()
      expect(config.ctx.roleId).toEqual("PUBLIC")
      expect(config.ctx.appId).toEqual("app_test")
      expect(config.next).toHaveBeenCalled()
    })

    it("rejects an embed session for another app", async () => {
      mockAuthWithCookie()
      config.ctx.state.embedSSOWorkspaceId = "app_other"
      await config.executeMiddleware()
      expect(config.throw).toHaveBeenCalledWith(
        403,
        "Embed SSO session is restricted to its application"
      )
      expect(config.next).not.toHaveBeenCalled()
    })

    it("allows an embed session for its own app", async () => {
      mockAuthWithCookie()
      config.ctx.state.embedSSOWorkspaceId = "app_test"
      await config.executeMiddleware()
      expect(config.next).toHaveBeenCalled()
    })
  })

  describe("check functionality when logged in", () => {
    async function checkExpected() {
      config.setUser()
      await config.executeMiddleware()

      expect(config.ctx.roleId).toEqual("PUBLIC")
      expect(config.ctx.user.role._id).toEqual("PUBLIC")
      expect(config.ctx.appId).toEqual("app_test")
      expect(config.next).toHaveBeenCalled()
    }

    it("should be able to setup an app token on a first call", async () => {
      mockAuthWithCookie()
      await checkExpected()
    })

    it("should perform correct on a first call", async () => {
      mockReset()
      jest.mock("@budibase/backend-core", () => {
        const core = jest.requireActual("@budibase/backend-core")
        return {
          ...core,
          db: {
            ...core.db,
            dbExists: () => true,
          },
          utils: {
            getWorkspaceIdFromCtx: () => {
              return "app_test"
            },
            setCookie: jest.fn(),
            getCookie: jest.fn(),
          },
          cache: {
            user: {
              getUser: async () => {
                return {
                  _id: "us_uuid1",
                }
              },
            },
          },
        }
      })
      await checkExpected()
    })
  })

  describe("development workspace access", () => {
    beforeEach(() => {
      config.ctx.path = "/api/queries/query_test"
    })

    it("denies a BASIC user without a browser User-Agent", async () => {
      mockWorkspaceRequest()
      config.setUser()

      await config.executeMiddleware()

      expect(config.throw).toHaveBeenCalledWith(403, "Builder access required")
      expect(config.next).not.toHaveBeenCalled()
    })

    it("redirects a BASIC user navigating to a development page", async () => {
      mockWorkspaceRequest()
      config.setUser()
      config.ctx.path = "/builder/workspace/app_dev_test/home"
      config.ctx.userAgent = { browser: "Chrome" }

      await config.executeMiddleware()

      expect(config.ctx.redirect).toHaveBeenCalledWith("/")
      expect(config.next).not.toHaveBeenCalled()
    })

    it("denies a BASIC browser API request with 403", async () => {
      mockWorkspaceRequest()
      config.setUser()
      config.ctx.userAgent = { browser: "Chrome" }

      await config.executeMiddleware()

      expect(config.throw).toHaveBeenCalledWith(403, "Builder access required")
      expect(config.next).not.toHaveBeenCalled()
    })

    it("denies an anonymous API request", async () => {
      mockWorkspaceRequest()

      await config.executeMiddleware()

      expect(config.throw).toHaveBeenCalledWith(403, "Builder access required")
      expect(config.next).not.toHaveBeenCalled()
    })

    it("allows a direct workspace builder", async () => {
      mockWorkspaceRequest({
        user: {
          _id: "us_uuid1",
          roleId: "BASIC",
          builder: { apps: ["app_test"] },
        },
      })
      config.setUser()

      await config.executeMiddleware()

      expect(config.next).toHaveBeenCalled()
    })

    it("allows a builder grant from a group", async () => {
      mockWorkspaceRequest({
        user: {
          _id: "us_uuid1",
          userGroups: ["group_test"],
          roles: { app_test: "BASIC" },
        },
        groupBuilderAppIds: ["app_test"],
      })
      config.setUser()

      await config.executeMiddleware()

      expect(config.next).toHaveBeenCalled()
    })

    it("allows a grandfathered Creator", async () => {
      mockWorkspaceRequest({
        user: {
          _id: "us_uuid1",
          roleId: "BASIC",
          builder: { creator: true, allWorkspaces: true },
        },
      })
      config.setUser()

      await config.executeMiddleware()

      expect(config.next).toHaveBeenCalled()
    })

    it("allows a global admin", async () => {
      mockWorkspaceRequest({
        user: {
          _id: "us_uuid1",
          roleId: "BASIC",
          admin: { global: true },
        },
      })
      config.setUser()

      await config.executeMiddleware()

      expect(config.next).toHaveBeenCalled()
    })

    it("preserves the public webhook exception", async () => {
      mockWorkspaceRequest()
      config.ctx.path = "/api/webhooks/trigger/test"

      await config.executeMiddleware()

      expect(config.next).toHaveBeenCalled()
    })

    it("leaves published workspace requests available to BASIC users", async () => {
      mockWorkspaceRequest({ workspaceId: "app_test" })
      config.setUser()

      await config.executeMiddleware()

      expect(config.next).toHaveBeenCalled()
    })
  })
})
