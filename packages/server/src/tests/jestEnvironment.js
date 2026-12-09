const { TestEnvironment } = require("jest-environment-node")

module.exports = class extends TestEnvironment {
  async setup() {
    await super.setup()
    this.global.budibaseTestServers = new Set()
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
      await super.teardown()
    }
  }
}
