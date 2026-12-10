import { TokenExpiredError } from "jsonwebtoken"
import { Cookie, Header } from "../../constants"
import { authenticated } from "../authenticated"
import { structures } from "../../../tests"

jest.mock("../../utils", () => ({
  ...jest.requireActual("../../utils"),
  getCookie: jest.fn(),
  openJwt: jest.fn(),
  clearCookie: jest.fn(),
  isValidInternalAPIKey: jest.fn().mockReturnValue(false),
}))
jest.mock("dd-trace", () => ({ setUser: jest.fn() }))
jest.mock("../../cache/user", () => ({ getUser: jest.fn() }))
jest.mock("../../security/sessions", () => ({
  getSession: jest.fn(),
  updateSessionTTL: jest.fn(),
}))
jest.mock("../../context/identity", () => ({
  doInUserContext: jest.fn((_user, _ctx, next) => next()),
}))

import * as utils from "../../utils"
import * as userCache from "../../cache/user"
import * as sessions from "../../security/sessions"

const getCookieMock = jest.mocked(utils.getCookie)
const openJwtMock = jest.mocked(utils.openJwt)
const clearCookieMock = jest.mocked(utils.clearCookie)
const getUserMock = jest.mocked(userCache.getUser)
const getSessionMock = jest.mocked(sessions.getSession)

describe("authenticated middleware — JWT expiration guard", () => {
  let ctx: ReturnType<typeof structures.koa.newContext>
  let next: jest.Mock

  beforeEach(() => {
    jest.clearAllMocks()
    ctx = structures.koa.newContext()
    next = jest.fn()
  })

  it("rejects a legacy cookie token without exp and clears the auth cookie", async () => {
    getCookieMock.mockReturnValue({ sessionId: "sid", userId: "uid" })

    await expect(authenticated()(ctx, next)).rejects.toThrow()

    expect(clearCookieMock).toHaveBeenCalledWith(ctx, Cookie.Auth)
    expect(ctx.throw).toHaveBeenCalledWith(
      401,
      "Session token missing expiration, please log in again"
    )
  })

  it("rejects a legacy header token without exp without touching the cookie", async () => {
    getCookieMock.mockReturnValue(undefined)
    ctx.request.headers[Header.TOKEN] = "legacy.header.token"
    openJwtMock.mockReturnValue({ sessionId: "sid", userId: "uid" })

    await expect(authenticated()(ctx, next)).rejects.toThrow()

    expect(clearCookieMock).not.toHaveBeenCalledWith(ctx, Cookie.Auth)
    expect(ctx.throw).toHaveBeenCalledWith(
      401,
      "Session token missing expiration, please log in again"
    )
  })

  it("clears the auth cookie when an expired JWT raises TokenExpiredError", async () => {
    getCookieMock.mockImplementation(() => {
      throw new TokenExpiredError("jwt expired", new Date())
    })

    await expect(authenticated()(ctx, next)).rejects.toThrow()

    expect(clearCookieMock).toHaveBeenCalledWith(ctx, Cookie.Auth)
  })

  it("removes builder and admin privileges from an embed SSO session", async () => {
    const user = structures.users.adminUser({
      _id: "us_victim",
      builder: { creator: true, allWorkspaces: true },
    })
    getCookieMock.mockReturnValue({
      userId: "us_victim",
      sessionId: "session-1",
      exp: Math.floor(Date.now() / 1000) + 3600,
    })
    getSessionMock.mockResolvedValue({
      userId: "us_victim",
      sessionId: "session-1",
      tenantId: "tenant_A",
      email: user.email,
      embedSSOWorkspaceId: "app_A",
      csrfToken: "csrf-1",
      createdAt: new Date().toISOString(),
      lastAccessedAt: new Date().toISOString(),
    })
    getUserMock.mockResolvedValue(user)

    await authenticated()(ctx, next)

    expect(ctx.state.embedSSOWorkspaceId).toBe("app_A")
    expect(ctx.user).toMatchObject({ _id: "us_victim", csrfToken: "csrf-1" })
    expect(ctx.user).not.toHaveProperty("admin")
    expect(ctx.user).not.toHaveProperty("builder")
    expect(user.admin).toBeDefined()
    expect(user.builder).toBeDefined()
  })
})
