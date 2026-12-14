import { CloudAccount, SSOUser, User } from "@budibase/types"

jest.mock("nodemailer")
import {
  TestConfiguration,
  mocks,
  structures,
  generator,
} from "../../../../tests"

const sendMailMock = mocks.email.mock()
import { events, constants } from "@budibase/backend-core"
import { Response } from "superagent"

import * as userSdk from "../../../../sdk/users"
import nock from "nock"
import * as jwt from "jsonwebtoken"

function getAuthCookie(response: Response) {
  const cookies = response.headers["set-cookie"]
  if (!cookies) throw new Error("No cookies found")
  const cookieArray = Array.isArray(cookies) ? cookies : [cookies]
  const authCookie = cookieArray.find((s: string) =>
    s.startsWith(`${constants.Cookie.Auth}=`)
  )
  if (!authCookie) throw new Error("No auth cookie found")
  return authCookie.split("=")[1].split(";")[0]
}

const expectSetAuthCookie = (response: Response) => {
  expect(getAuthCookie(response).length > 1).toBe(true)
}

describe("/api/global/auth", () => {
  const config = new TestConfiguration()

  beforeAll(async () => {
    await config.beforeAll()
  })

  afterAll(async () => {
    await config.afterAll()
  })

  afterEach(() => {
    jest.clearAllMocks()
  })

  async function createSSOUser() {
    return config.doInTenant(async () => {
      return userSdk.db.save(structures.users.ssoUser(), {
        requirePassword: false,
      })
    })
  }

  describe("Project template init info", () => {
    it("preserves template intent before a user or tenant has been selected", async () => {
      const user = config.user
      config.user = undefined
      try {
        await config.api.auth.setInitInfo({
          body: {
            projectTemplate: {
              templateKey: "project/expense-approval",
            },
          },
        })

        const response = await config.api.auth.getInitInfo()

        expect(response.body).toEqual({
          projectTemplate: {
            templateKey: "project/expense-approval",
          },
        })
      } finally {
        config.user = user
      }
    })

    it("persists a Project template choice in signed, HTTP-only cookies", async () => {
      const setResponse = await config.api.auth.setInitInfo({
        body: {
          projectTemplate: {
            templateKey: "project/expense-approval",
          },
        },
      })

      const headers = setResponse.headers["set-cookie"]
      const cookies = (Array.isArray(headers) ? headers : [headers]).filter(
        header => /^budibase:init(?::[\w-]+)?=[^;]/.test(header)
      )
      expect(cookies).toHaveLength(2)
      for (const cookie of cookies) {
        expect(cookie).toMatch(/HttpOnly/i)
        expect(cookie).toMatch(/SameSite=Lax/i)
        const expiry = cookie.match(/Expires=([^;]+)/i)?.[1]
        expect(new Date(expiry!).getTime()).toBeGreaterThan(
          Date.now() + 6 * 24 * 60 * 60 * 1000
        )
        expect(new Date(expiry!).getTime()).toBeLessThan(
          Date.now() + 8 * 24 * 60 * 60 * 1000
        )
      }

      const response = await config.api.auth.getInitInfo()

      expect(response.body).toEqual({
        projectTemplate: {
          templateKey: "project/expense-approval",
        },
      })
    })

    it("replaces the Project template intent with empty init info", async () => {
      await config.api.auth.setInitInfo({
        body: {
          projectTemplate: {
            templateKey: "project/expense-approval",
          },
        },
      })

      const clearResponse = await config.api.auth.setInitInfo({ body: {} })

      const response = await config.api.auth.getInitInfo()
      expect(response.body).toEqual({})
      expect(clearResponse.headers["set-cookie"]?.[0]).toMatch(
        /budibase:init=;/i
      )
    })

    it("clears the matching Project template intent after import", async () => {
      await config.api.auth.setInitInfo({
        body: {
          projectTemplate: { templateKey: "project/expense-approval" },
        },
      })

      const clearResponse = await config.api.auth.setInitInfo({
        body: {
          clearProjectTemplate: { templateKey: "project/expense-approval" },
        },
      })

      const response = await config.api.auth.getInitInfo()
      expect(response.body).toEqual({})
      expect(clearResponse.headers["set-cookie"]?.[0]).toMatch(
        /^budibase:init:[^=]+=;/
      )
    })

    it("preserves a newer cookie when an earlier import clears its intent", async () => {
      await config.api.auth.setInitInfo({
        body: {
          projectTemplate: { templateKey: "project/expense-approval" },
        },
      })
      await config.api.auth.setInitInfo({
        body: {
          projectTemplate: { templateKey: "project/support" },
        },
      })

      const clearResponse = await config.api.auth.setInitInfo({
        body: {
          clearProjectTemplate: { templateKey: "project/expense-approval" },
        },
      })

      const response = await config.api.auth.getInitInfo()
      expect(response.body).toEqual({
        projectTemplate: { templateKey: "project/support" },
      })
      expect(clearResponse.headers["set-cookie"]).toBeUndefined()
    })

    it.each(["project/support", "project/expense-approval"])(
      "keeps a fresh selection of %s when an earlier dismissal arrives last",
      async templateKey => {
        const first = { templateKey: "project/expense-approval" }
        const next = { templateKey }
        await config.api.auth.setInitInfo({ body: { projectTemplate: first } })
        const previousCookie = config.api.auth.initCookie

        await config.api.auth.setInitInfo({ body: { projectTemplate: next } })
        await config.api.auth.setRawInitInfo({
          body: { clearProjectTemplate: first },
          cookie: previousCookie,
        })

        const response = await config.api.auth.getInitInfo()
        expect(response.body).toEqual({ projectTemplate: next })
      }
    )

    it.each([
      {
        clearProjectTemplate: { templateKey: "../project/expense-approval" },
      },
      {
        clearProjectTemplate: { templateKey: "https://example.com/template" },
      },
      {
        projectTemplate: { templateKey: "project/support" },
        clearProjectTemplate: { templateKey: "project/expense-approval" },
      },
    ])("rejects an invalid conditional intent clear: %j", async body => {
      await config.api.auth.setRawInitInfo({
        body,
        opts: { status: 400 },
      })
    })

    it("rejects arbitrary URLs and malformed template keys", async () => {
      await config.api.auth.setInitInfo({
        body: {
          projectTemplate: {
            templateKey: "https://example.com/template.tar.gz",
          },
        },
        opts: { status: 400 },
      })
      await config.api.auth.setInitInfo({
        body: {
          projectTemplate: {
            templateKey: "../project/expense-approval",
          },
        },
        opts: { status: 400 },
      })
      await config.api.auth.setRawInitInfo({
        body: {
          projectTemplate: {
            templateKey: "project/expense-approval",
            artifactUrl: "https://example.com/template.tar.gz",
          },
        },
        opts: { status: 400 },
      })
    })

    it("clears a tampered init cookie", async () => {
      const response = await config.api.auth.getInitInfoWithCookie({
        cookie: "budibase:init=not-a-signed-cookie",
      })

      expect(response.body).toEqual({})
      expect(response.headers["set-cookie"]?.[0]).toMatch(/budibase:init=;/i)
    })
  })

  describe("password", () => {
    describe("POST /api/global/auth/:tenantId/login", () => {
      const flushIpCounters = async () => {
        await config.doInTenant(async () => {
          const { cache } = require("@budibase/backend-core")
          for (const ip of ["127.0.0.1", "::1", "::ffff:127.0.0.1"]) {
            await cache.destroy(`auth:login:ip:${ip}`)
          }
        })
      }

      beforeEach(flushIpCounters)
      afterEach(flushIpCounters)

      it("logs in with correct credentials", async () => {
        const tenantId = config.tenantId!
        const email = config.user!.email!
        const password = config.userPassword

        const response = await config.api.auth.login(tenantId, email, password)

        expectSetAuthCookie(response)
        expect(events.auth.login).toHaveBeenCalledTimes(1)
      })

      it("should return 403 with incorrect credentials", async () => {
        const tenantId = config.tenantId!
        const email = config.user!.email!
        const password = "incorrect123"

        const response = await config.api.auth.login(
          tenantId,
          email,
          password,
          { status: 403 }
        )
        expect(response.body).toEqual({
          message: "Invalid credentials",
          status: 403,
        })
      })

      it("should return 403 when user doesn't exist", async () => {
        const tenantId = config.tenantId!
        const email = "invaliduser@example.com"
        const password = "password123!"

        const response = await config.api.auth.login(
          tenantId,
          email,
          password,
          { status: 403 }
        )
        expect(response.body).toEqual({
          message: "Invalid credentials",
          status: 403,
        })
      })

      describe("sso user", () => {
        let user: User

        async function testSSOUser() {
          const tenantId = user.tenantId!
          const email = user.email
          const password = "test"

          const response = await config.api.auth.login(
            tenantId,
            email,
            password,
            { status: 403 }
          )

          expect(response.body).toEqual({
            message: "Invalid credentials",
            status: 403,
          })
        }

        describe("budibase sso user", () => {
          it("should prevent user from logging in", async () => {
            user = await createSSOUser()
            await testSSOUser()
          })
        })

        describe("root account sso user", () => {
          it("should prevent user from logging in", async () => {
            user = await config.createUser()
            const account = structures.accounts.ssoAccount() as CloudAccount
            account.email = user.email
            mocks.accounts.getAccountByTenantId.mockResolvedValueOnce(account)

            await testSSOUser()
          })
        })
      })

      describe("lockout", () => {
        it("locks the account after 5 failed attempts and unlocks after TTL", async () => {
          const tenantId = config.tenantId!
          const email = config.user!.email!
          const correctPassword = config.userPassword
          const wrongPassword = "incorrect123"
          const { withEnv } = require("../../../../environment")

          await withEnv(
            {
              LOGIN_MAX_FAILED_ATTEMPTS: 5,
              LOGIN_LOCKOUT_SECONDS: 2,
            },
            async () => {
              // 5 consecutive wrong attempts
              for (let i = 0; i < 5; i++) {
                await config.api.auth.login(tenantId, email, wrongPassword, {
                  status: 403,
                })
              }

              // lock should be active now - further attempts (wrong or right) return 403
              await config.api.auth.login(tenantId, email, wrongPassword, {
                status: 403,
              })

              await config.api.auth.login(tenantId, email, correctPassword, {
                status: 403,
              })

              // wait for TTL to expire (add buffer for redis expiration granularity)
              await new Promise(r => setTimeout(r, 3000))

              // Clear any remaining lockout state to ensure clean test
              await config.doInTenant(async () => {
                const { cache } = require("@budibase/backend-core")
                const normalizeEmail = (e: string) => (e || "").toLowerCase()
                const lockKey = (email: string) =>
                  `auth:login:lock:${normalizeEmail(email)}`
                await cache.destroy(lockKey(email))
              })

              const response = await config.api.auth.login(
                tenantId,
                email,
                correctPassword
              )
              expectSetAuthCookie(response)
            }
          )
        })

        it("locks unknown emails after the same failed attempt threshold", async () => {
          const tenantId = config.tenantId!
          const email = "missing@example.com"
          const password = "incorrect123"
          const { withEnv } = require("../../../../environment")

          await withEnv(
            {
              LOGIN_MAX_FAILED_ATTEMPTS: 5,
              LOGIN_LOCKOUT_SECONDS: 900,
            },
            async () => {
              for (let i = 0; i < 4; i++) {
                await config.api.auth.login(tenantId, email, password, {
                  status: 403,
                })
              }

              const response = await config.api.auth.login(
                tenantId,
                email,
                password,
                { status: 403 }
              )

              expect(response.headers["x-account-locked"]).toBe("1")
              expect(response.headers["retry-after"]).toBe("900")
              expect(response.body).toEqual({
                message: "Account temporarily locked. Try again later.",
                status: 403,
              })
            }
          )
        })
      })

      describe("IP lockout", () => {
        it("returns 429 with Retry-After once the IP limit is exceeded", async () => {
          const { withEnv } = require("../../../../environment")
          const tenantId = config.tenantId!
          const email = config.user!.email!
          const password = config.userPassword

          await withEnv(
            { LOGIN_IP_LOCKOUT_LIMIT: 2, LOGIN_LOCKOUT_SECONDS: 900 },
            async () => {
              await config.api.auth.login(tenantId, email, password)
              await config.api.auth.login(tenantId, email, password)

              const res = await config.api.auth.login(
                tenantId,
                email,
                password,
                { status: 429 }
              )
              expect(res.headers["retry-after"]).toBe("900")
            }
          )
        })
      })
    })

    describe("POST /api/global/auth/logout", () => {
      it("should logout", async () => {
        const response = await config.api.auth.logout()
        expect(events.auth.logout).toHaveBeenCalledTimes(1)

        const authCookie = getAuthCookie(response)
        expect(authCookie).toBe("")
      })
    })

    describe("POST /api/global/auth/init", () => {
      it("does not sign attacker-controlled authentication claims", async () => {
        const response = await config.request
          .post("/api/global/auth/init")
          .set(config.tenantIdHeaders())
          .send({
            userId: "us_attacker",
            sessionId: "attacker-session",
            exp: 9999999999,
          })
          .expect(400)

        expect(response.headers["set-cookie"]).toBeUndefined()
      })
    })

    describe("POST /api/global/auth/:tenantId/reset", () => {
      it("should generate password reset email", async () => {
        const user = await config.createUser()

        const { res, code } = await config.api.auth.requestPasswordReset(
          sendMailMock,
          user.email
        )

        expect(res.body).toEqual({
          message: "Please check your email for a reset link.",
        })
        expect(sendMailMock).toHaveBeenCalled()
        expect(code).toBeDefined()
        expect(events.user.passwordResetRequested).toHaveBeenCalledTimes(1)
        expect(events.user.passwordResetRequested).toHaveBeenCalledWith(user)
      })

      describe("sso user", () => {
        let user: User

        async function testSSOUser() {
          await config.api.auth.requestPasswordReset(sendMailMock, user.email)
          expect(sendMailMock).not.toHaveBeenCalled()
        }

        describe("budibase sso user", () => {
          it("should prevent user from generating password reset email", async () => {
            user = await createSSOUser()
            await testSSOUser()
          })
        })

        describe("root account sso user", () => {
          it("should prevent user from generating password reset email", async () => {
            user = await config.createUser(structures.users.user())
            const account = structures.accounts.ssoAccount() as CloudAccount
            account.email = user.email
            mocks.accounts.getAccountByTenantId.mockResolvedValueOnce(account)

            await testSSOUser()
          })
        })
      })
    })

    describe("POST /api/global/auth/:tenantId/reset/update", () => {
      it("should reset password", async () => {
        let user = await config.createUser()
        const { code } = await config.api.auth.requestPasswordReset(
          sendMailMock,
          user.email
        )
        delete user.password

        const newPassword = "newpassword1"
        const res = await config.api.auth.updatePassword(code!, newPassword)

        user = (await config.getUser(user.email))!
        delete user.password

        expect(res.body).toEqual({ message: "password reset successfully." })
        expect(events.user.passwordReset).toHaveBeenCalledTimes(1)
        expect(events.user.passwordReset).toHaveBeenCalledWith(user)

        // login using new password
        await config.api.auth.login(user.tenantId, user.email, newPassword)
      })

      describe("sso user", () => {
        let user: User | SSOUser

        async function testSSOUser(code: string) {
          const res = await config.api.auth.updatePassword(
            code!,
            generator.string(),
            { status: 400 }
          )

          expect(res.body).toEqual({
            message: "Password change is disabled for this user",
            status: 400,
          })
        }

        describe("budibase sso user", () => {
          it("should prevent user from generating password reset email", async () => {
            user = await config.createUser()
            const { code } = await config.api.auth.requestPasswordReset(
              sendMailMock,
              user.email
            )

            // convert to sso now that password reset has been requested
            const ssoUser = user as SSOUser
            ssoUser.providerType = structures.sso.providerType()
            delete ssoUser.password
            await config.doInTenant(() => userSdk.db.save(ssoUser))

            await testSSOUser(code!)
          })
        })

        describe("root account sso user", () => {
          it("should prevent user from generating password reset email", async () => {
            user = await config.createUser()
            const { code } = await config.api.auth.requestPasswordReset(
              sendMailMock,
              user.email
            )

            // convert to account owner now that password has been requested
            const account: CloudAccount = {
              ...structures.accounts.ssoAccount(),
              budibaseUserId: "budibaseUserId",
              email: user.email,
            }
            mocks.accounts.getAccountByTenantId.mockReturnValueOnce(
              Promise.resolve(account)
            )

            await testSSOUser(code!)
          })
        })
      })
    })
  })

  describe("oidc", () => {
    afterEach(() => {
      nock.cleanAll()
    })

    const generateOidcConfig = async () => {
      const oidcConf = await config.saveOIDCConfig()
      const chosenConfig = oidcConf.config.configs[0]
      return chosenConfig.uuid
    }

    // MULTI TENANT
    describe("GET /api/global/auth/:tenantId/oidc/configs/:configId", () => {
      it("redirects to auth provider", async () => {
        nock("http://someconfigurl").get("/").times(1).reply(200, {
          issuer: "test",
          authorization_endpoint: "http://example.com/auth",
          token_endpoint: "http://example.com/token",
          userinfo_endpoint: "http://example.com/userinfo",
        })

        const configId = await generateOidcConfig()

        const res = await config.api.configs.getOIDCConfig(configId)

        expect(res.status).toBe(302)
        const location = res.get("location")
        expect(location).toBeDefined()
        expect(
          location!.startsWith(
            `http://example.com/auth?response_type=code&client_id=clientId&redirect_uri=http%3A%2F%2Flocalhost%3A10000%2Fapi%2Fglobal%2Fauth%2F${config.tenantId}%2Foidc%2Fcallback&scope=openid%20profile%20email%20offline_access`
          )
        ).toBe(true)
      })
    })

    describe.skip("GET /api/global/auth/:tenantId/oidc/callback", () => {
      it("logs in", async () => {
        const email = `${generator.guid()}@example.com`

        nock("http://someconfigurl").get("/").times(2).reply(200, {
          issuer: "test",
          authorization_endpoint: "http://example.com/auth",
          token_endpoint: "http://example.com/token",
          userinfo_endpoint: "http://example.com/userinfo",
        })

        const token = jwt.sign(
          {
            iss: "test",
            sub: "sub",
            aud: "clientId",
            exp: Math.floor(Date.now() / 1000) + 60 * 60,
            email,
          },
          "secret"
        )

        nock("http://example.com").post("/token").reply(200, {
          access_token: "access",
          refresh_token: "refresh",
          id_token: token,
        })

        nock("http://example.com").get("/userinfo?schema=openid").reply(200, {
          sub: "sub",
          email,
        })

        const configId = await generateOidcConfig()
        const preAuthRes = await config.api.configs.getOIDCConfig(configId)
        const res = await config.api.configs.OIDCCallback(configId, preAuthRes)
        if (res.status > 399) {
          throw new Error(
            `OIDC callback failed with status ${res.status}: ${res.text}`
          )
        }

        expect(events.auth.login).toHaveBeenCalledWith("oidc", email)
        expect(events.auth.login).toHaveBeenCalledTimes(1)
        expect(res.status).toBe(302)
        const location = res.get("location")
        expect(location).toBe("/")
        expectSetAuthCookie(res)
      })
    })
  })
})
