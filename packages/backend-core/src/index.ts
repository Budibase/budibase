export * as configs from "./configs"
export * as events from "./events"
export * as users from "./users"
export * as userUtils from "./users/utils"
export * as roles from "./security/roles"
export * as permissions from "./security/permissions"
export * as accounts from "./accounts"
export * as installation from "./installation"
export * as features from "./features"
export * as sessions from "./security/sessions"
export * as platform from "./platform"
export * as auth from "./auth"
export * as constants from "./constants"
export * as logging from "./logging"
export * as middleware from "./middleware"
export * as plugins from "./plugin"
export * as encryption from "./security/encryption"
export * as queue from "./queue"
export * as db from "./db"
export * as context from "./context"
export * as cache from "./cache"
export * as objectStore from "./objectStore"
export * as tarExtraction from "./tarExtraction"
export * as redis from "./redis"
export { Client as RedisClient } from "./redis"
export * as locks from "./redis/redlockImpl"
export * as utils from "./utils"
export * as errors from "./errors"
export * as warnings from "./warnings"
export * as timers from "./timers"
export { default as env, withEnv, setEnv } from "./environment"
export * as blacklist from "./blacklist"
export * as docUpdates from "./docUpdates"
export * as docIds from "./docIds"
export * as security from "./security"
export * as sql from "./sql"
export * as csv from "./csv"
export { Duration } from "@budibase/shared-core"
export * from "./Endpoint"
// Add context to tenancy for backwards compatibility
// only do this for external usages to prevent internal
// circular dependencies
import * as context from "./context"
import * as _tenancy from "./tenancy"

export const tenancy = {
  ..._tenancy,
  ...context,
}

// expose error classes directly
export * from "./errors"

// expose warning classes directly
export * from "./warnings"

// expose constants directly
export * from "./constants"

// expose package init function
import * as db from "./db"

export const init = (opts: any = {}) => {
  db.init(opts.db)
}
