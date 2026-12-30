import { context, roles } from "@budibase/backend-core"
import { ContextUserMetadata, UserCtx, UserMetadata } from "@budibase/types"
import { InternalTables } from "../db/utils"
import { getGlobalUser } from "./global"
import { stripSensitiveUserFields } from "./sensitiveUserFields"

export function getUserFullName(user: {
  firstName?: string
  lastName?: string
  email?: string
}) {
  const firstName = user.firstName?.trim()
  const lastName = user.lastName?.trim()

  if (firstName && lastName) {
    return `${firstName} ${lastName}`
  }

  return firstName || lastName || undefined
}

export async function getFullUser(
  userId: string
): Promise<ContextUserMetadata> {
  const global = await getGlobalUser(userId)
  let metadata: UserMetadata | undefined = undefined

  // always prefer the user metadata _id and _rev
  delete global._id
  delete global._rev

  try {
    // this will throw an error if the db doesn't exist, or there is no appId
    const db = context.getWorkspaceDB()
    metadata = await db.get<UserMetadata>(userId)
    delete metadata.csrfToken
    stripSensitiveUserFields(metadata)
  } catch (err) {
    // it is fine if there is no user metadata yet
  }
  const mergedUser = {
    ...metadata,
    ...global,
    builder: global.builder,
    roleId: global.roleId || roles.BUILTIN_ROLE_IDS.PUBLIC,
    tableId: InternalTables.USER_METADATA,
    // make sure the ID is always a local ID, not a global one
    _id: userId,
  }

  return {
    ...mergedUser,
    fullName: getUserFullName(mergedUser),
  }
}

export function publicApiUserFix(ctx: UserCtx) {
  if (!ctx.request.body) {
    return ctx
  }
  if (!ctx.request.body._id && ctx.params.userId) {
    ctx.request.body._id = ctx.params.userId
  }
  if (!ctx.request.body.roles) {
    ctx.request.body.roles = {}
  }
  return ctx
}
