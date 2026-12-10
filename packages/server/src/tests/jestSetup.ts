import { resetHttpMocking } from "./jestEnv"
import * as matchers from "jest-extended"
import * as timers from "@budibase/backend-core/src/timers"
import nock from "nock"

declare global {
  var budibaseRestoreNock: (() => void) | undefined
}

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
  timers.cleanup()
  await resetHttpMocking()
})
