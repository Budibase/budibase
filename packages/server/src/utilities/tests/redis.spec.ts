import { EventEmitter } from "events"
import { redis } from "@budibase/backend-core"
import { init, shutdown } from "../redis"

describe("mock Redis lifecycle", () => {
  it("removes the listeners after repeated startup and shutdown", async () => {
    const probe = await redis.Client.init(redis.utils.Databases.GENERIC_CACHE)
    try {
      const { client } = probe
      if (
        !("context" in client) ||
        typeof client.context !== "object" ||
        client.context === null ||
        !("modifiedKeyEvents" in client.context) ||
        !(client.context.modifiedKeyEvents instanceof EventEmitter)
      ) {
        throw new Error("Expected an ioredis-mock modified-key emitter")
      }

      const emitter = client.context.modifiedKeyEvents
      const baseline = emitter.listenerCount("modified")
      try {
        await Promise.all([init(), redis.clients.init()])
        await init()
      } finally {
        await shutdown()
      }
      expect(emitter.listenerCount("modified")).toBe(baseline)
    } finally {
      await probe.finish()
    }
  })
})
