import { context, events, withEnv } from "@budibase/backend-core"
import { mocks, structures } from "@budibase/backend-core/tests"
import { AuditLogDoc, Event, IdentityType } from "@budibase/types"
import { TestConfiguration } from "../../../../tests"

mocks.licenses.useAuditLogs()

const BASE_IDENTITY = {
  account: undefined,
  type: IdentityType.USER,
}
const USER_AUDIT_LOG_COUNT = 3
const APP_ID = "app_1"

describe("/api/global/auditlogs (%s)", () => {
  const config = new TestConfiguration()

  beforeAll(async () => {
    await config.beforeAll()
  })

  afterAll(async () => {
    await config.afterAll()
  })

  describe("POST /api/global/auditlogs/search", () => {
    it("should be able to fire some events (create audit logs)", async () => {
      await context.doInTenant(config.tenantId, async () => {
        const userId = config.user!._id!
        const identity = {
          ...BASE_IDENTITY,
          _id: userId,
          tenantId: config.tenantId,
        }
        await context.doInIdentityContext(identity, async () => {
          for (let i = 0; i < USER_AUDIT_LOG_COUNT; i++) {
            await events.user.created(structures.users.user())
          }
          await context.doInWorkspaceContext(APP_ID, async () => {
            await events.app.created(structures.apps.app(APP_ID))
          })
          // fetch the user created events
          const response = await config.api.auditLogs.search({
            events: [Event.USER_CREATED],
          })
          expect(response.data).toBeDefined()
          // there will be an initial event which comes from the default user creation
          expect(response.data.length).toBe(USER_AUDIT_LOG_COUNT + 1)
        })
      })
    })

    it("should be able to search by event", async () => {
      const response = await config.api.auditLogs.search({
        events: [Event.USER_CREATED],
      })
      expect(response.data.length).toBeGreaterThan(0)
      for (let log of response.data) {
        expect(log.event).toBe(Event.USER_CREATED)
      }
    })

    it("should be able to search by time range (frozen)", async () => {
      // this is frozen, only need to add 1 and minus 1
      const now = new Date()
      const start = new Date()
      start.setSeconds(now.getSeconds() - 1)
      const end = new Date()
      end.setSeconds(now.getSeconds() + 1)
      const response = await config.api.auditLogs.search({
        startDate: start.toISOString(),
        endDate: end.toISOString(),
      })
      expect(response.data.length).toBeGreaterThan(0)
      for (let log of response.data) {
        expect(log.timestamp).toBe(now.toISOString())
      }
    })

    it("should be able to search by user ID", async () => {
      const userId = config.user!._id!
      const response = await config.api.auditLogs.search({
        userIds: [userId],
      })
      expect(response.data.length).toBeGreaterThan(0)
      for (let log of response.data) {
        expect(log.user._id).toBe(userId)
      }
    })

    it("should be able to search by app ID", async () => {
      const response = await config.api.auditLogs.search({
        appIds: [APP_ID],
      })
      expect(response.data.length).toBeGreaterThan(0)
      for (let log of response.data) {
        expect(log.app?._id).toBe(APP_ID)
      }
    })

    it("should be able to search by full string", async () => {
      const response = await config.api.auditLogs.search({
        fullSearch: "User",
      })
      expect(response.data.length).toBeGreaterThan(0)
      for (let log of response.data) {
        expect(log.name.includes("User")).toBe(true)
      }
    })
  })

  describe("AUDIT_LOG_OUTPUT", () => {
    let stdout: jest.SpyInstance

    beforeEach(() => {
      stdout = jest
        .spyOn(process.stdout, "write")
        .mockImplementation(() => true)
    })

    afterEach(() => {
      stdout.mockRestore()
    })

    const writtenLines = (email: string) =>
      stdout.mock.calls
        .map(([chunk]) => chunk.toString())
        .filter(line => line.includes(email))

    it("writes new audit logs to stdout in the same format as the download", async () => {
      const email = "stdout-output@example.com"

      // the audit log is saved by a queue job, wait until it has been output
      // (which happens after the save) before downloading
      const response = await withEnv(
        { AUDIT_LOG_OUTPUT: "stdout" },
        async () => {
          await context.doInTenant(config.tenantId, () =>
            context.doInIdentityContext(
              {
                ...BASE_IDENTITY,
                _id: config.user!._id!,
                tenantId: config.tenantId,
              },
              () => events.user.created(structures.users.user({ email }))
            )
          )
          for (let i = 0; i < 50 && writtenLines(email).length === 0; i++) {
            await new Promise(resolve => setTimeout(resolve, 100))
          }
          return await config.api.auditLogs.download({
            events: [Event.USER_CREATED],
          })
        }
      )
      const written = writtenLines(email)
      expect(written).toHaveLength(1)
      expect(written[0].endsWith("\n")).toBe(true)
      const outputLog: AuditLogDoc = JSON.parse(written[0])

      const downloaded: (AuditLogDoc & { _revisions?: unknown })[] =
        response.text
          .split("\n")
          .filter(Boolean)
          .map((line: string) => JSON.parse(line))
      // the download is built from a CouchDB replication, which adds _revisions
      const { _revisions, ...stored } = downloaded.find(
        log => log._id === outputLog._id
      )!
      expect(_revisions).toBeDefined()
      expect(outputLog).toStrictEqual(stored)
    })
  })
})
