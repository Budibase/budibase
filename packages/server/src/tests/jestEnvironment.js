const { channel } = require("node:diagnostics_channel")
const { TestEnvironment } = require("jest-environment-node")

// Jest reloads dd-trace per suite, but its identity channel is process-wide.
const identityChannel = channel("datadog:identity:update")

module.exports = class extends TestEnvironment {
  async setup() {
    await super.setup()
    this.global.budibaseTestServers = new Set()
    this.identitySubscribers = new Set(identityChannel._subscribers)
  }

  async teardown() {
    try {
      await Promise.all(
        Array.from(this.global.budibaseTestServers, server => {
          return new Promise((resolve, reject) => {
            server.close(error => {
              if (error && error.code !== "ERR_SERVER_NOT_RUNNING") {
                reject(error)
              } else {
                resolve()
              }
            })
          })
        })
      )
    } finally {
      try {
        this.global.budibaseRestoreNock?.()
        for (const subscriber of [...(identityChannel._subscribers ?? [])]) {
          if (!this.identitySubscribers.has(subscriber)) {
            identityChannel.unsubscribe(subscriber)
          }
        }
      } finally {
        await super.teardown()
      }
    }
  }
}
