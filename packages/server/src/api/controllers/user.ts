import { context, db as dbCore } from "@budibase/backend-core"
import {
  ContextUserMetadata,
  Ctx,
  DeleteUserMetadataResponse,
  FetchUserMetadataResponse,
  FindUserMetadataResponse,
  Flags,
  GetUserFlagsResponse,
  SetUserFlagRequest,
  SetUserFlagResponse,
  UpdateSelfMetadataRequest,
  UpdateSelfMetadataResponse,
  UpdateUserMetadataRequest,
  UpdateUserMetadataResponse,
  UserCtx,
} from "@budibase/types"
import {
  generateUserFlagID,
  InternalTables,
  USER_METDATA_PREFIX,
} from "../../db/utils"
import sdk from "../../sdk"
import { stripSensitiveUserFields } from "../../utilities/sensitiveUserFields"
import { getFullUser } from "../../utilities/users"

const USER_PREFIX = `${dbCore.DocumentType.USER}${dbCore.SEPARATOR}`
const USER_METADATA_USER_PREFIX = `${USER_METDATA_PREFIX}${USER_PREFIX}`

const isUserMetadataId = (id?: string) =>
  typeof id === "string" &&
  ((id.startsWith(USER_PREFIX) && id.length > USER_PREFIX.length) ||
    (id.startsWith(USER_METADATA_USER_PREFIX) &&
      id.length > USER_METADATA_USER_PREFIX.length))

export async function fetchMetadata(ctx: Ctx<void, FetchUserMetadataResponse>) {
  ctx.body = await sdk.users.fetchMetadata()
}

export async function updateSelfMetadata(
  ctx: UserCtx<UpdateSelfMetadataRequest, UpdateSelfMetadataResponse>
) {
  // overwrite the ID with current users
  ctx.request.body._id = ctx.user?._id
  // make sure no stale rev
  delete ctx.request.body._rev
  // make sure no csrf token
  delete ctx.request.body.csrfToken
  await updateMetadata(ctx)
}

export async function updateMetadata(
  ctx: UserCtx<UpdateUserMetadataRequest, UpdateUserMetadataResponse>
) {
  const db = context.getWorkspaceDB()
  const user = ctx.request.body
  if (!isUserMetadataId(user._id)) {
    ctx.throw(400, "Invalid user metadata document ID")
  }
  const metadata: ContextUserMetadata = {
    _id: user._id,
    _rev: user._rev,
    tableId: InternalTables.USER_METADATA,
    tenantId: user.tenantId,
    email: user.email,
    userId: user.userId,
    firstName: user.firstName,
    lastName: user.lastName,
    roleId: user.roleId,
    status: user.status,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
    appFavourites: user.appFavourites,
    appSort: user.appSort,
    lastVisitedWorkspaceId: user.lastVisitedWorkspaceId,
    tours: user.tours,
    defaultLayout: user.defaultLayout,
  }
  stripSensitiveUserFields(metadata)
  ctx.body = await db.put(metadata)
}

export async function destroyMetadata(
  ctx: UserCtx<void, DeleteUserMetadataResponse>
) {
  const db = context.getWorkspaceDB()
  if (!isUserMetadataId(ctx.params.id)) {
    ctx.throw(400, "Invalid user metadata document ID")
  }
  try {
    const dbUser = await sdk.users.get(ctx.params.id)
    await db.remove(dbUser._id!, dbUser._rev)
  } catch (err) {
    // error just means the global user has no config in this app
  }
  ctx.body = {
    message: `User metadata ${ctx.params.id} deleted.`,
  }
}

export async function findMetadata(
  ctx: UserCtx<void, FindUserMetadataResponse>
) {
  ctx.body = await getFullUser(ctx.params.id)
}

export async function setFlag(
  ctx: UserCtx<SetUserFlagRequest, SetUserFlagResponse>
) {
  const userId = ctx.user?._id
  const { flag, value } = ctx.request.body
  if (!flag) {
    ctx.throw(400, "Must supply a 'flag' field in request body.")
  }
  const flagDocId = generateUserFlagID(userId!)
  const db = context.getWorkspaceDB()
  let doc: Flags
  try {
    doc = await db.get<Flags>(flagDocId)
  } catch (err) {
    doc = { _id: flagDocId }
  }
  doc[flag] = value || true
  await db.put(doc)
  ctx.body = { message: "Flag set successfully" }
}

export async function getFlags(ctx: UserCtx<void, GetUserFlagsResponse>) {
  const userId = ctx.user?._id
  const docId = generateUserFlagID(userId!)
  const db = context.getWorkspaceDB()
  let doc: Flags
  try {
    doc = await db.get<Flags>(docId)
  } catch (err) {
    doc = { _id: docId }
  }
  ctx.body = doc
}
