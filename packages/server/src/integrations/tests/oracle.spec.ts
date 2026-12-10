import { utils } from "@budibase/backend-core"
import oracledb, { type Connection, type ConnectionAttributes } from "oracledb"
import oracle from "../oracle"

jest.mock("@budibase/backend-core", () => {
  const actual = jest.requireActual<typeof import("@budibase/backend-core")>(
    "@budibase/backend-core"
  )
  return {
    ...actual,
    utils: { ...actual.utils, requireSafeHostIp: jest.fn() },
  }
})

describe("Oracle transaction session setup", () => {
  afterEach(() => {
    jest.restoreAllMocks()
  })

  it.each([undefined, new Error("Close failed")])(
    "closes the connection and preserves the setup error when close returns %s",
    async closeError => {
      const setupError = new Error("Session setup failed")
      const execute = jest.fn().mockRejectedValue(setupError)
      const close = closeError
        ? jest.fn().mockRejectedValue(closeError)
        : jest.fn().mockResolvedValue(undefined)
      jest.mocked(utils.requireSafeHostIp).mockResolvedValue("192.0.2.1")
      const driver: {
        getConnection: (
          attributes: ConnectionAttributes
        ) => Promise<Pick<Connection, "execute" | "close">>
      } = oracledb
      jest.spyOn(driver, "getConnection").mockResolvedValueOnce({
        execute,
        close,
      })
      jest.spyOn(console, "error").mockImplementation(() => {})

      const integration = new oracle.integration({
        host: "example.com",
        port: 1521,
        database: "service",
        user: "test",
        password: "test",
      })
      const run = jest.fn()

      await expect(integration.transaction(run)).rejects.toBe(setupError)
      expect(close).toHaveBeenCalledTimes(1)
      expect(run).not.toHaveBeenCalled()
    }
  )
})
