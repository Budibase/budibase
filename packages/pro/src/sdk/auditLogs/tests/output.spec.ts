import { context, withEnv } from "@budibase/backend-core"
import { mocks } from "@budibase/backend-core/tests"
import { AuditLogDoc, Event } from "@budibase/types"
import { DBTestConfiguration } from "../../../../tests"
import { write } from "../auditLogs"

describe("audit log console output", () => {
  const config = new DBTestConfiguration()

  beforeAll(() => {
    mocks.licenses.useAuditLogs()
  })

  let log: jest.SpyInstance

  beforeEach(() => {
    log = jest.spyOn(console, "log").mockImplementation(() => {})
    log.mockClear()
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  const writeEvent = () =>
    config.doInTenant(() =>
      write(Event.USER_CREATED, { email: "test@example.com" })
    )

  it("logs each audit log when ENABLE_AUDIT_LOG_CONSOLE is set", async () => {
    const saved = await withEnv({ ENABLE_AUDIT_LOG_CONSOLE: "1" }, writeEvent)

    expect(log).toHaveBeenCalledWith("Audit log", {
      _logKey: "auditLog",
      ...saved,
    })
    const stored = await config.doInTenant(() =>
      context.getAuditLogsDB().get<AuditLogDoc>(saved!._id!)
    )
    expect(stored.event).toBe(Event.USER_CREATED)
  })

  it("does not log audit logs when ENABLE_AUDIT_LOG_CONSOLE is not set", async () => {
    await withEnv({ ENABLE_AUDIT_LOG_CONSOLE: undefined }, writeEvent)

    expect(log).not.toHaveBeenCalledWith("Audit log", expect.anything())
  })
})
