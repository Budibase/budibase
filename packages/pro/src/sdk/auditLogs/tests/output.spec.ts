import dgram from "dgram"
import dns from "dns"
import net from "net"
import { context, withEnv } from "@budibase/backend-core"
import { mocks } from "@budibase/backend-core/tests"
import { AuditLogDoc, AuditLogSystemUser, Event } from "@budibase/types"
import { DBTestConfiguration } from "../../../../tests"
import { write } from "../auditLogs"

describe("audit log output", () => {
  const config = new DBTestConfiguration()

  beforeAll(() => {
    mocks.licenses.useAuditLogs()
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  const writeEvent = () =>
    config.doInTenant(() =>
      write(Event.USER_CREATED, { email: "test@example.com" })
    )

  it("writes each audit log to stdout as a JSON line and still stores it", async () => {
    const stdout = jest
      .spyOn(process.stdout, "write")
      .mockImplementation(() => true)

    const saved = await withEnv({ AUDIT_LOG_OUTPUT: "stdout" }, writeEvent)

    expect(stdout).toHaveBeenCalledWith(`${JSON.stringify(saved)}\n`)
    const stored = await config.doInTenant(() =>
      context.getAuditLogsDB().get<AuditLogDoc>(saved!._id!)
    )
    expect(stored.event).toBe(Event.USER_CREATED)
  })

  it("does not write to stdout when output is not configured", async () => {
    const stdout = jest
      .spyOn(process.stdout, "write")
      .mockImplementation(() => true)

    await withEnv({ AUDIT_LOG_OUTPUT: undefined }, writeEvent)

    expect(stdout).not.toHaveBeenCalled()
  })

  it("sends audit logs to syslog over UDP", async () => {
    const server = dgram.createSocket("udp4")
    await new Promise<void>(resolve => server.bind(0, "127.0.0.1", resolve))
    const received = new Promise<string>(resolve =>
      server.once("message", msg => resolve(msg.toString()))
    )

    const saved = await withEnv(
      {
        AUDIT_LOG_OUTPUT: "syslog",
        AUDIT_LOG_SYSLOG_HOST: "127.0.0.1",
        AUDIT_LOG_SYSLOG_PORT: `${server.address().port}`,
        AUDIT_LOG_SYSLOG_PROTOCOL: "udp",
        AUDIT_LOG_SYSLOG_FACILITY: "local0",
      },
      writeEvent
    )

    const message = await received
    server.close()
    expect(message).toMatch(/^<134>1 \S+ \S+ budibase \d+ audit - /)
    expect(message.endsWith(JSON.stringify(saved))).toBe(true)
  })

  it("writes each audit log to stderr as a JSON line", async () => {
    const stderr = jest
      .spyOn(process.stderr, "write")
      .mockImplementation(() => true)

    const saved = await withEnv({ AUDIT_LOG_OUTPUT: "stderr" }, writeEvent)

    expect(stderr).toHaveBeenCalledWith(`${JSON.stringify(saved)}\n`)
  })

  it("sends audit logs to syslog over TCP using newline framing", async () => {
    const server = net.createServer()
    let data = ""
    const received = new Promise<string>(resolve => {
      server.on("connection", socket => {
        socket.on("data", chunk => {
          data += chunk.toString()
          if (data.endsWith("\n")) {
            socket.destroy()
            resolve(data)
          }
        })
      })
    })
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve))
    const address = server.address() as net.AddressInfo

    const saved = await withEnv(
      {
        AUDIT_LOG_OUTPUT: "syslog",
        AUDIT_LOG_SYSLOG_HOST: "127.0.0.1",
        AUDIT_LOG_SYSLOG_PORT: `${address.port}`,
        AUDIT_LOG_SYSLOG_PROTOCOL: "tcp",
        AUDIT_LOG_SYSLOG_FACILITY: "auth",
      },
      writeEvent
    )

    const message = await received
    server.close()
    expect(message).toMatch(/^<38>1 \S+ \S+ budibase \d+ audit - /)
    expect(message.endsWith(`${JSON.stringify(saved)}\n`)).toBe(true)
  })

  it("sends audit logs to an IPv6 syslog host over UDP", async () => {
    const server = dgram.createSocket("udp6")
    await new Promise<void>(resolve => server.bind(0, "::1", resolve))
    const received = new Promise<string>(resolve =>
      server.once("message", msg => resolve(msg.toString()))
    )

    const saved = await withEnv(
      {
        AUDIT_LOG_OUTPUT: "syslog",
        AUDIT_LOG_SYSLOG_HOST: "::1",
        AUDIT_LOG_SYSLOG_PORT: `${server.address().port}`,
        AUDIT_LOG_SYSLOG_PROTOCOL: "udp",
        AUDIT_LOG_SYSLOG_FACILITY: "local0",
      },
      writeEvent
    )

    const message = await received
    server.close()
    expect(message.endsWith(JSON.stringify(saved))).toBe(true)
  })

  it("rejects facilities that are not syslog facility names", async () => {
    const consoleError = jest.spyOn(console, "error").mockImplementation()

    await withEnv(
      {
        AUDIT_LOG_OUTPUT: "syslog",
        AUDIT_LOG_SYSLOG_HOST: "127.0.0.1",
        AUDIT_LOG_SYSLOG_PROTOCOL: "udp",
        AUDIT_LOG_SYSLOG_FACILITY: "constructor",
      },
      writeEvent
    )

    expect(consoleError).toHaveBeenCalledWith(
      "bb-alert: Failed to output audit log",
      new Error('Invalid AUDIT_LOG_SYSLOG_FACILITY "constructor"')
    )
  })

  it.each(["abc", "70000"])(
    "logs an alert for an invalid syslog port %s",
    async port => {
      const consoleError = jest.spyOn(console, "error").mockImplementation()
      const lookup = jest.spyOn(dns, "lookup")

      await withEnv(
        {
          AUDIT_LOG_OUTPUT: "syslog",
          AUDIT_LOG_SYSLOG_HOST: "127.0.0.1",
          AUDIT_LOG_SYSLOG_PORT: port,
          AUDIT_LOG_SYSLOG_PROTOCOL: "udp",
        },
        writeEvent
      )

      expect(consoleError).toHaveBeenCalledWith(
        "bb-alert: Failed to output audit log",
        new Error(`Invalid AUDIT_LOG_SYSLOG_PORT "${port}"`)
      )
      expect(lookup).not.toHaveBeenCalled()
    }
  )

  it("still stores the audit log when the output is misconfigured", async () => {
    const consoleError = jest.spyOn(console, "error").mockImplementation()

    const saved = await withEnv({ AUDIT_LOG_OUTPUT: "file" }, writeEvent)

    expect(consoleError).toHaveBeenCalledWith(
      "bb-alert: Failed to output audit log",
      expect.any(Error)
    )
    const stored = await config.doInTenant(() =>
      context.getAuditLogsDB().get<AuditLogDoc>(saved!._id!)
    )
    expect(stored._id).toBe(saved!._id)
  })

  describe("env values coerced to 0 by backend-core", () => {
    const doc: AuditLogDoc = {
      timestamp: new Date().toISOString(),
      event: Event.USER_CREATED,
      name: "User created",
      userId: AuditLogSystemUser,
      metadata: {},
    }

    // withEnv sets backend-core env directly, so it skips the coercion these
    // tests cover; reload the modules with process.env set instead
    const outputWithProcessEnv = async (vars: Record<string, string>) => {
      const previous = Object.fromEntries(
        Object.keys(vars).map(key => [key, process.env[key]])
      )
      Object.assign(process.env, vars)
      try {
        await jest.isolateModulesAsync(async () => {
          const { output } = await import("../output")
          output(doc)
        })
      } finally {
        for (const [key, value] of Object.entries(previous)) {
          if (value === undefined) {
            delete process.env[key]
          } else {
            process.env[key] = value
          }
        }
      }
    }

    it("treats AUDIT_LOG_OUTPUT=false as disabled", async () => {
      const stdout = jest
        .spyOn(process.stdout, "write")
        .mockImplementation(() => true)
      const consoleError = jest.spyOn(console, "error").mockImplementation()

      await outputWithProcessEnv({ AUDIT_LOG_OUTPUT: "false" })

      expect(stdout).not.toHaveBeenCalled()
      expect(consoleError).not.toHaveBeenCalled()
    })

    it("does not send AUDIT_LOG_SYSLOG_FACILITY=false as the kern facility", async () => {
      const lookup = jest.spyOn(dns, "lookup")

      await outputWithProcessEnv({
        AUDIT_LOG_OUTPUT: "syslog",
        AUDIT_LOG_SYSLOG_HOST: "127.0.0.1",
        AUDIT_LOG_SYSLOG_PROTOCOL: "udp",
        AUDIT_LOG_SYSLOG_FACILITY: "false",
      })

      expect(lookup).not.toHaveBeenCalled()
    })
  })
})
