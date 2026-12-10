import { resetHttpMocking } from "./jestEnv"
import { settlePlatformActions } from "./settlePlatformActions"
import * as matchers from "jest-extended"
import { timers } from "@budibase/backend-core"
import nock from "nock"
import type { Server } from "node:http"

declare global {
  var budibaseRestoreNock: (() => void) | undefined
  var budibaseTestServers: Set<Server> | undefined
}

jest.mock("../app", () => {
  const app = jest.requireActual<typeof import("../app")>("../app")
  globalThis.budibaseTestServers?.add(app.getServer())
  return app
})

expect.extend(matchers)
if (!process.env.CI) {
  // set a longer timeout in dev for debugging 100 seconds
  jest.setTimeout(100 * 1000)
} else {
  jest.setTimeout(30 * 1000)
}

nock.disableNetConnect()
nock.enableNetConnect(host => {
  return (
    host.includes("localhost") ||
    host.includes("127.0.0.1") ||
    host.includes("::1")
  )
})
globalThis.budibaseRestoreNock = () => nock.restore()

afterAll(async () => {
  try {
    await settlePlatformActions()
  } finally {
    timers.cleanup()
    await resetHttpMocking()
  }
})
