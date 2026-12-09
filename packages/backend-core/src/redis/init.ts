import Client from "./redis"
import * as utils from "./utils"
import env from "../environment"

let userClient: Client,
  sessionClient: Client,
  workspaceClient: Client,
  cacheClient: Client,
  openapiImportSpecsClient: Client,
  writethroughClient: Client,
  lockClient: Client,
  socketClient: Client,
  inviteListClient: Client,
  passwordResetClient: Client,
  docWritethroughClient: Client

let initialization: Promise<void> | undefined

export async function init() {
  initialization ??= initialize().catch(async error => {
    try {
      await closeClients()
    } finally {
      initialization = undefined
    }
    throw error
  })
  await initialization
}

async function initialize() {
  userClient = await Client.init(utils.Databases.USER_CACHE)
  sessionClient = await Client.init(
    utils.Databases.SESSIONS,
    env.REDIS_CLUSTERED ? undefined : utils.SelectableDatabase.SESSIONS
  )
  workspaceClient = await Client.init(utils.Databases.WORKSPACE_METADATA)
  cacheClient = await Client.init(utils.Databases.GENERIC_CACHE)
  openapiImportSpecsClient = await Client.init(
    utils.Databases.OPENAPI_IMPORT_SPECS,
    utils.SelectableDatabase.OPENAPI_IMPORT_SPECS
  )
  lockClient = await Client.init(utils.Databases.LOCKS)
  writethroughClient = await Client.init(utils.Databases.WRITE_THROUGH)
  inviteListClient = await Client.init(utils.Databases.INVITATIONS_LIST)
  passwordResetClient = await Client.init(utils.Databases.PW_RESETS)
  socketClient = await Client.init(
    utils.Databases.SOCKET_IO,
    utils.SelectableDatabase.SOCKET_IO
  )
  docWritethroughClient = await Client.init(utils.Databases.DOC_WRITE_THROUGH)
}

export async function shutdown() {
  if (!initialization) {
    return
  }
  await initialization
  try {
    await closeClients()
  } finally {
    initialization = undefined
  }
}

async function closeClients() {
  await userClient?.finish()
  await sessionClient?.finish()
  await workspaceClient?.finish()
  await cacheClient?.finish()
  await openapiImportSpecsClient?.finish()
  await writethroughClient?.finish()
  await lockClient?.finish()
  await inviteListClient?.finish()
  await passwordResetClient?.finish()
  await socketClient?.finish()
  await docWritethroughClient?.finish()
}

if (!env.isTest()) {
  process.on("exit", async () => {
    await shutdown()
  })
}

export async function getUserClient() {
  await init()
  return userClient
}

export async function getSessionClient() {
  await init()
  return sessionClient
}

export async function getWorkspaceClient() {
  await init()
  return workspaceClient
}

export async function getCacheClient() {
  await init()
  return cacheClient
}

export async function getOpenapiImportSpecsClient() {
  await init()
  return openapiImportSpecsClient
}

export async function getWritethroughClient() {
  await init()
  return writethroughClient
}

export async function getLockClient() {
  await init()
  return lockClient
}

export async function getSocketClient() {
  await init()
  return socketClient
}

export async function getInviteListClient() {
  await init()
  return inviteListClient
}

export async function getPasswordResetClient() {
  await init()
  return passwordResetClient
}

export async function getDocWritethroughClient() {
  await init()
  return writethroughClient
}
