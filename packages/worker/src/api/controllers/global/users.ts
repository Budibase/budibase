import {
  utils as backendCoreUtils,
  cache,
  constants,
  context,
  db,
  events,
  locks,
  platform,
  roles,
  tenancy,
  users,
} from "@budibase/backend-core"
import { db as proDb } from "@budibase/pro"
import {
  BpmStatusKey,
  BpmStatusValue,
  dataFilters,
  utils,
} from "@budibase/shared-core"
import {
  AcceptUserInviteRequest,
  AcceptUserInviteResponse,
  AddSSoUserRequest,
  AddSSoUserResponse,
  BulkUserRequest,
  BulkUserResponse,
  ChangeTenantOwnerEmailRequest,
  CheckInviteResponse,
  CountUserResponse,
  CreateAdminUserRequest,
  CreateAdminUserResponse,
  Ctx,
  DeleteInviteUserRequest,
  DeleteInviteUsersRequest,
  DeleteInviteUsersResponse,
  DeleteUserResponse,
  EditUserPermissionsResponse,
  APIWarningCode,
  FetchUsersResponse,
  FindUserResponse,
  GetUserInvitesResponse,
  Hosting,
  InviteUserRequest,
  InviteUserResponse,
  InviteUsersRequest,
  InviteUsersResponse,
  LockName,
  LockType,
  LookupAccountHolderResponse,
  LookupTenantUserResponse,
  OIDCUser,
  SaveUserResponse,
  SearchUsersRequest,
  SearchUsersResponse,
  StrippedUser,
  UnsavedUser,
  UpdateInviteResponse,
  User,
  UserGroup,
  UserCtx,
  UserIdentifier,
  type WorkspaceUserInviteRequest,
  type WorkspaceUserInviteResponse,
} from "@budibase/types"
import emailValidator from "email-validator"
import env from "../../../environment"
import * as userSdk from "../../../sdk/users"
import { checkAnyUserExists } from "../../../utilities/users"

const MAX_USERS_UPLOAD_LIMIT = 1000

const stripUsers = (users: (User | StrippedUser)[]): StrippedUser[] => {
  return users.map(user => ({
    _id: user._id,
    email: user.email,
    tenantId: user.tenantId,
    userId: user.userId,
  }))
}

type FullSearchUsersResponse = Omit<SearchUsersResponse, "data"> & {
  data: User[]
}

const projectSearchUser = (user: User): User => ({
  _id: user._id,
  _rev: user._rev,
  tenantId: user.tenantId,
  email: user.email,
  userId: user.userId,
  firstName: user.firstName,
  lastName: user.lastName,
  roles: user.roles,
  admin: user.admin ? { global: user.admin.global } : undefined,
  builder: user.builder
    ? {
        global: user.builder.global,
        apps: user.builder.apps,
        creator: user.builder.creator,
      }
    : undefined,
  status: user.status,
  createdAt: user.createdAt,
  updatedAt: user.updatedAt,
  userGroups: user.userGroups,
  budibaseAccess: user.budibaseAccess,
  accountPortalAccess: user.accountPortalAccess,
  scimInfo: user.scimInfo ? { isSync: user.scimInfo.isSync } : undefined,
})

const sanitizeSearchResponse = ({
  response,
  canViewUsers,
}: {
  response: FullSearchUsersResponse
  canViewUsers: boolean
}): SearchUsersResponse => {
  return {
    ...response,
    data: canViewUsers
      ? response.data.map(projectSearchUser)
      : stripUsers(response.data),
  }
}

export const save = async (ctx: UserCtx<UnsavedUser, SaveUserResponse>) => {
  try {
    const currentUserId = ctx.user?._id
    const tenantId = context.getTenantId()
    const requestUser: User = { ...ctx.request.body, tenantId }

    // Do not allow the account holder role to be changed
    if (
      requestUser.admin?.global !== true ||
      requestUser.builder?.global !== true
    ) {
      const accountMetadata = await users.getExistingAccounts([
        requestUser.email,
      ])
      if (accountMetadata?.length > 0) {
        throw Error("Cannot set role of account holder")
      }
    }

    const user = await userSdk.save({
      user: requestUser,
      options: {
        currentUserId,
        skipPasswordRegexValidation: requestUser.forceResetPassword === true,
      },
    })

    ctx.body = {
      _id: user._id!,
      _rev: user._rev!,
      email: user.email,
    }
  } catch (err: any) {
    ctx.throw(err.status || 400, err?.message || err)
  }
}

export const changeTenantOwnerEmail = async (
  ctx: Ctx<ChangeTenantOwnerEmailRequest, void>
) => {
  if (!ctx.internal) {
    ctx.throw(403, "Unauthorized")
  }

  const { newAccountEmail, originalEmail, tenantIds } = ctx.request.body
  try {
    for (const tenantId of tenantIds) {
      await tenancy.doInTenant(tenantId, async () => {
        const tenantUser = (await userSdk.db.getUserByEmail(
          originalEmail
        )) as OIDCUser
        if (!tenantUser) {
          return
        }
        tenantUser.email = newAccountEmail

        tenantUser.provider = undefined
        tenantUser.providerType = undefined
        tenantUser.thirdPartyProfile = undefined
        tenantUser.profile = undefined
        tenantUser.oauth2 = undefined

        await userSdk.db.save(tenantUser, {
          currentUserId: tenantUser._id,
          isAccountHolder: true,
          allowChangingEmail: true,
        })
      })
    }
    ctx.status = 200
  } catch (err: any) {
    ctx.throw(err.status || 400, err?.message || err)
  }
}

export const addSsoSupport = async (
  ctx: Ctx<AddSSoUserRequest, AddSSoUserResponse>
) => {
  if (!ctx.internal) {
    ctx.throw(403, "Unauthorized")
  }
  const { email, ssoId } = ctx.request.body
  try {
    const [userByEmail] = await users.getExistingPlatformUsers([email])
    if (!userByEmail) {
      ctx.throw(404, "Not Found")
    }

    await platform.users.addSsoUser(
      ssoId,
      email,
      userByEmail.userId,
      userByEmail.tenantId
    )
    // Need to get the _rev of the user doc to update
    const userById = await platform.users.getUserDoc(userByEmail.userId)
    await platform.users.updateUserDoc({
      ...userById,
      email,
      ssoId,
    })
    ctx.body = { message: "SSO support added." }
  } catch (err: any) {
    ctx.throw(err.status || 400, err?.message || err)
  }
}

const bulkDelete = async (
  users: Array<UserIdentifier>,
  currentUserId: string
) => {
  if (users.find(u => u.userId === currentUserId)) {
    throw new Error("Unable to delete self.")
  }
  return await userSdk.db.bulkDelete(users)
}

const bulkCreate = async (users: User[], groupIds: string[]) => {
  if (!env.SELF_HOSTED && users.length > MAX_USERS_UPLOAD_LIMIT) {
    throw new Error(
      "Max limit for upload is 1000 users. Please reduce file size and try again."
    )
  }
  const userGroups = await userSdk.getInitialUserGroups({
    userGroups: groupIds,
  })
  const changes = await userSdk.validateGroupChanges({
    userGroups,
    isDefaultAssignment: !groupIds?.length,
  })
  const created = await userSdk.db.bulkCreate(users, userGroups, {
    assignDefaultGroup: false,
  })
  await userSdk.recordGroupChanges({
    changes,
    userIds: created.successful.map(user => user._id!),
  })
  return created
}

export const bulkUpdate = async (
  ctx: Ctx<BulkUserRequest, BulkUserResponse>
) => {
  const currentUserId = ctx.user._id
  const input = ctx.request.body
  let created, deleted
  try {
    if (input.create) {
      const tenantId = context.getTenantId()
      const users: User[] = input.create.users.map(user => ({
        ...user,
        tenantId,
      }))
      created = await bulkCreate(users, input.create.groups)
    }
    if (input.delete) {
      deleted = await bulkDelete(input.delete.users, currentUserId)
    }
  } catch (err: any) {
    ctx.throw(err.status || 400, err?.message || err)
  }
  ctx.body = { created, deleted }
}

const parseBooleanParam = (param: any) => {
  return !(param && param === "false")
}

export const adminUser = async (
  ctx: Ctx<CreateAdminUserRequest, CreateAdminUserResponse>
) => {
  const { email, password, tenantId, ssoId, givenName, familyName } =
    ctx.request.body

  if (
    context.isMultiTenant() ||
    (tenantId && tenantId !== constants.DEFAULT_TENANT_ID)
  ) {
    const apiKey = ctx.request.headers[constants.Header.API_KEY]
    if (
      typeof apiKey !== "string" ||
      !backendCoreUtils.isValidInternalAPIKey(apiKey)
    ) {
      ctx.throw(403, "Unauthorized")
    }
  }

  await tenancy.doInTenant(tenantId, async () => {
    // account portal sends a pre-hashed password - honour param to prevent double hashing
    const hashPassword = parseBooleanParam(ctx.request.query.hashPassword)
    // account portal sends no password for SSO users
    const requirePassword = parseBooleanParam(ctx.request.query.requirePassword)

    const userExists = await checkAnyUserExists()
    if (userExists) {
      ctx.throw(
        403,
        "You cannot initialise once an global user has been created."
      )
    }

    try {
      const finalUser = await userSdk.db.createAdminUser(email, tenantId, {
        password,
        ssoId,
        hashPassword,
        requirePassword,
        firstName: givenName,
        lastName: familyName,
      })

      await events.identification.identifyTenantGroup(
        tenantId,
        env.SELF_HOSTED ? Hosting.SELF : Hosting.CLOUD,
        Date.now()
      )

      ctx.body = {
        _id: finalUser._id!,
        _rev: finalUser._rev!,
        email: finalUser.email,
      }
    } catch (err: any) {
      ctx.throw(err.status || 400, err?.message || err)
    }
  })
}

export const countByWorkspace = async (
  ctx: UserCtx<void, CountUserResponse>
) => {
  const workspaceId = ctx.params.workspaceId
  try {
    ctx.body = await userSdk.db.countUsersByWorkspace(workspaceId)
  } catch (err: any) {
    ctx.throw(err.status || 400, err?.message || err)
  }
}

export const destroy = async (ctx: UserCtx<void, DeleteUserResponse>) => {
  const id = ctx.params.id
  if (id === ctx.user._id) {
    ctx.throw(400, "Unable to delete self.")
  }

  await userSdk.db.destroy(id)

  ctx.body = {
    message: `User ${id} deleted.`,
  }
}

export const search = async (
  ctx: UserCtx<SearchUsersRequest, SearchUsersResponse>
) => {
  const body = ctx.request.body

  // TODO: for now only two supported search keys; string.email and equal._id
  if (body?.query) {
    // Clean numeric prefixing. This will overwrite duplicate search fields,
    // but this is fine because we only support a single custom search on
    // email and id
    for (let filters of Object.values(body.query)) {
      if (filters && typeof filters === "object") {
        for (let [field, value] of Object.entries(filters)) {
          delete filters[field]
          const cleanedField = db.removeKeyNumbering(field)
          if (filters[cleanedField] !== undefined) {
            ctx.throw(400, "Only 1 filter per field is supported")
          }
          filters[cleanedField] = value
        }
      }
    }
    // Validate we aren't trying to search on any illegal fields
    if (!utils.isSupportedUserSearch(body.query)) {
      ctx.throw(400, "Can only search by string.email, equal._id or oneOf._id")
    }
  }

  const hasWorkspaceId =
    body && Object.prototype.hasOwnProperty.call(body, "workspaceId")
  const hasGroupFilter = !!body.groupIds?.length
  const hasWorkspaceRoleFilter = !!body.workspaceRoleId

  if (hasWorkspaceRoleFilter && !body.workspaceId) {
    ctx.throw(400, "Workspace role filters require a workspace ID")
  }

  if (hasWorkspaceId || hasGroupFilter || hasWorkspaceRoleFilter) {
    let response = hasWorkspaceId
      ? await searchWorkspaceUsers(body)
      : await searchGroupUsers(body)
    ctx.body = sanitizeSearchResponse({
      response,
      canViewUsers: users.hasBuilderPermissions(ctx.user),
    })
    return
  }

  let response: FullSearchUsersResponse = { data: [] }

  if (body.paginate === false) {
    response.data = await userSdk.db.getUsersByAppAccess({
      appId: body.appId,
      limit: body.limit,
    })
  } else {
    const paginated = await userSdk.core.paginatedUsers(body)
    // user hashed password shouldn't ever be returned
    for (let user of paginated.data) {
      if (user) {
        delete user.password
      }
    }
    response = {
      data: paginated.data,
      hasNextPage: paginated.hasNextPage,
      nextPage: paginated.nextPage,
    }
  }

  ctx.body = sanitizeSearchResponse({
    response,
    canViewUsers: users.hasBuilderPermissions(ctx.user),
  })
}

const DEFAULT_USER_LIMIT = 8
const GLOBAL_PERMISSION_USER_PAGE_LIMIT = 1000

const filterAndPaginateUsers = ({
  userList,
  body,
}: {
  userList: User[]
  body: SearchUsersRequest
}): FullSearchUsersResponse => {
  const query = body.query
  const limit = body.limit ?? DEFAULT_USER_LIMIT
  let filtered = userList

  if (query) {
    filtered = dataFilters.search(filtered, { query }).rows
  }

  const getBookmarkValue = (user: User) => {
    if (query?.string?.email && user.email) {
      return user.email.toLowerCase()
    }
    return user._id
  }

  filtered.sort((userA, userB) => {
    if (query?.string?.email) {
      const emailA = userA.email?.toLowerCase() || ""
      const emailB = userB.email?.toLowerCase() || ""
      if (emailA !== emailB) {
        return emailA.localeCompare(emailB)
      }
    }
    return (userA._id || "").localeCompare(userB._id || "")
  })

  const bookmark = body.bookmark
  const pagedUsers = bookmark
    ? filtered.filter(user => (getBookmarkValue(user) || "") >= bookmark)
    : filtered
  const { data, hasNextPage, nextPage } = db.pagination(pagedUsers, limit, {
    paginate: true,
    property: "_id",
    getKey: getBookmarkValue,
  })

  for (let user of data) {
    delete user.password
  }

  return {
    data,
    hasNextPage,
    nextPage: hasNextPage ? nextPage : undefined,
  }
}

const searchGroupUsers = async (
  body: SearchUsersRequest
): Promise<FullSearchUsersResponse> => {
  const groupIds = [...new Set(body.groupIds || [])]
  const userIds = await proDb.groups.getUserIdsFromGroups(groupIds)
  const groupUsers = userIds.length ? await userSdk.db.bulkGet(userIds) : []

  return filterAndPaginateUsers({ userList: groupUsers, body })
}

const getGlobalPermissionUsers = async () => {
  const globalDb = context.getGlobalDB()
  const globalPermissionUsers = new Map<string, User>()
  let bookmark: string | undefined
  let nextBookmark: string | undefined

  do {
    const response = await globalDb.find<User>({
      selector: {
        _id: {
          $regex: `^${db.DocumentType.USER}${db.SEPARATOR}`,
        },
        $or: [{ "admin.global": true }, { "builder.global": true }],
      },
      limit: GLOBAL_PERMISSION_USER_PAGE_LIMIT,
      ...(bookmark ? { bookmark } : {}),
    })

    for (const user of response.docs) {
      if (user?._id) {
        globalPermissionUsers.set(user._id, user)
      }
    }

    nextBookmark =
      response.docs.length === GLOBAL_PERMISSION_USER_PAGE_LIMIT
        ? response.bookmark
        : undefined
    if (!nextBookmark || nextBookmark === bookmark) {
      break
    }
    bookmark = nextBookmark
  } while (bookmark)

  return [...globalPermissionUsers.values()]
}

const searchWorkspaceUsers = async (
  body: SearchUsersRequest
): Promise<FullSearchUsersResponse> => {
  const workspaceId = body.workspaceId
  if (!workspaceId) {
    return { data: [], hasNextPage: false }
  }

  const prodWorkspaceId = db.getProdWorkspaceID(workspaceId)
  const globalDb = context.getGlobalDB()

  const [workspaceUsers, globalPermissionUsers, workspaceGroups] =
    await Promise.all([
      db.queryGlobalView<User>(
        db.ViewName.USER_BY_WORKSPACE,
        db.getUsersByWorkspaceParams(prodWorkspaceId, {
          include_docs: true,
        }),
        undefined,
        { arrayResponse: true }
      ) as Promise<User[]>,
      getGlobalPermissionUsers(),
      globalDb
        .allDocs<UserGroup>(
          db.getDocParams(db.DocumentType.GROUP, null, {
            include_docs: true,
          })
        )
        .then(
          response =>
            response.rows
              .map(row => row.doc)
              .filter(group => !!group?.roles?.[prodWorkspaceId]) as UserGroup[]
        ),
    ])

  const workspaceGroupIds = workspaceGroups.map(group => group._id!)
  const workspaceGroupIdSet = new Set(workspaceGroupIds)
  const selectedGroupUserIds = body.groupIds?.length
    ? await proDb.groups.getUserIdsFromGroups(body.groupIds)
    : []

  let groupUsers: User[] = []
  if (workspaceGroupIds.length) {
    const groupUserIds =
      await proDb.groups.getUserIdsFromGroups(workspaceGroupIds)

    if (groupUserIds.length) {
      groupUsers = await userSdk.db.bulkGet(groupUserIds)
    }
  }

  const hasWorkspaceAccess = (user: User) => {
    if (users.isAdminOrBuilder(user, prodWorkspaceId)) {
      return true
    }
    if (user.roles?.[prodWorkspaceId]) {
      return true
    }
    return (user.userGroups || []).some(groupId =>
      workspaceGroupIdSet.has(groupId)
    )
  }

  const dedupedUsers = new Map<string, User>()
  for (const user of [
    ...workspaceUsers,
    ...globalPermissionUsers,
    ...groupUsers,
  ]) {
    if (user?._id) {
      dedupedUsers.set(user._id, user)
    }
  }

  let filtered = [...dedupedUsers.values()].filter(hasWorkspaceAccess)

  if (body.groupIds?.length) {
    const selectedGroupUserIdSet = new Set(selectedGroupUserIds)
    filtered = filtered.filter(user => selectedGroupUserIdSet.has(user._id))
  }

  if (body.workspaceRoleId) {
    const groupRoles = workspaceGroups
      .map(group => group.roles?.[prodWorkspaceId])
      .filter((roleId): roleId is string => !!roleId)
    const rolePriorities = new Map(
      await context.doInWorkspaceContext(workspaceId, async () =>
        Promise.all(
          [...new Set(groupRoles)].map(
            async roleId => [roleId, await roles.roleToNumber(roleId)] as const
          )
        )
      )
    )
    const groupsById = new Map(
      workspaceGroups.map(group => [group._id!, group] as const)
    )

    filtered = filtered.filter(user => {
      if (users.isAdminOrBuilder(user, workspaceId)) {
        return body.workspaceRoleId === roles.BUILTIN_ROLE_IDS.ADMIN
      }
      const directRole = user.roles?.[prodWorkspaceId]
      if (directRole) {
        return directRole === body.workspaceRoleId
      }

      let effectiveGroupRole: string | undefined
      let effectiveGroupRolePriority: number | undefined
      for (const groupId of user.userGroups || []) {
        const groupRole = groupsById.get(groupId)?.roles?.[prodWorkspaceId]
        if (!groupRole) {
          continue
        }
        const priority = rolePriorities.get(groupRole)
        if (
          priority != null &&
          (effectiveGroupRolePriority == null ||
            priority > effectiveGroupRolePriority)
        ) {
          effectiveGroupRole = groupRole
          effectiveGroupRolePriority = priority
        }
      }
      return effectiveGroupRole === body.workspaceRoleId
    })
  }

  return filterAndPaginateUsers({ userList: filtered, body })
}

// called internally by app server user fetch
export const fetch = async (ctx: UserCtx<void, FetchUsersResponse>) => {
  const all = await userSdk.db.allUsers()
  // user hashed password shouldn't ever be returned
  for (let user of all) {
    if (user) {
      delete user.password
    }
  }
  ctx.body = all
}

// called internally by app server user find
export const find = async (ctx: UserCtx<void, FindUserResponse>) => {
  ctx.body = await userSdk.db.getUser(ctx.params.id)
}

export const tenantUserLookup = async (
  ctx: UserCtx<void, LookupTenantUserResponse>
) => {
  const id = ctx.params.id
  // is email, check its valid
  if (id.includes("@") && !emailValidator.validate(id)) {
    ctx.throw(400, `${id} is not a valid email address to lookup.`)
  }
  const user = await userSdk.core.getFirstPlatformUser(id)
  if (user) {
    ctx.body = user
  } else {
    ctx.throw(400, "No tenant user found.")
  }
}

/**
 * This will be paginated to a default of the first 50 users,
 * So the account holder may not be found until further pagination has occurred
 */
export const accountHolderLookup = async (
  ctx: Ctx<void, LookupAccountHolderResponse>
) => {
  try {
    const users = await userSdk.core.getAllUsers()
    const response = await userSdk.core.getExistingAccounts(
      users.map(u => u.email)
    )
    const holder = response[0]
    if (!holder) {
      ctx.body = null
      return
    }
    holder._id = users.find(u => u.email === holder.email)?._id
    ctx.body = holder
  } catch (e) {
    ctx.body = null
  }
}

export const invite = async (
  ctx: Ctx<InviteUserRequest, InviteUserResponse>
) => {
  const request = ctx.request.body

  let multiRequest = [request]
  const response = await userSdk.invite(multiRequest)

  // explicitly throw for single user invite
  if (response.unsuccessful.length) {
    const reason = response.unsuccessful[0].reason
    if (reason === "Unavailable") {
      ctx.throw(400, reason)
    } else {
      ctx.throw(500, reason)
    }
  }

  ctx.body = {
    message: "Invitation has been sent.",
    successful: response.successful,
    unsuccessful: response.unsuccessful,
  }
}

export const inviteMultiple = async (
  ctx: Ctx<InviteUsersRequest, InviteUsersResponse>
) => {
  ctx.body = await userSdk.invite(ctx.request.body)
}

export const removeMultipleInvites = async (
  ctx: Ctx<DeleteInviteUsersRequest, DeleteInviteUsersResponse>
) => {
  const tenantId = context.getTenantId()
  const inviteCodesToRemove = ctx.request.body.map(
    (invite: DeleteInviteUserRequest) => invite.code
  )
  for (const code of inviteCodesToRemove) {
    await cache.invite.deleteCode(code, tenantId)
  }
  ctx.body = {
    message: "User invites successfully removed.",
  }
}

export const checkInvite = async (ctx: UserCtx<void, CheckInviteResponse>) => {
  const { code } = ctx.params
  const tenantId =
    typeof ctx.request.query.tenantId === "string"
      ? ctx.request.query.tenantId
      : undefined
  let invite
  try {
    invite = await cache.invite.getCode(code, tenantId)
  } catch (e) {
    console.warn("Error getting invite from code", e)
    ctx.throw(400, "There was a problem with the invite")
  }
  ctx.body = {
    email: invite.email,
  }
}

export const getUserInvites = async (
  ctx: UserCtx<void, GetUserInvitesResponse>
) => {
  try {
    // Restricted to the currently authenticated tenant
    ctx.body = await cache.invite.getInviteCodes()
  } catch (e) {
    ctx.throw(400, "There was a problem fetching invites")
  }
}

export const addWorkspaceIdToInvite = async (
  ctx: UserCtx<void, UpdateInviteResponse, { code: string; role: string }>
) => {
  const { code, role } = ctx.params
  if (role === "CREATOR" && !users.isAdmin(ctx.user)) {
    ctx.throw(403, "Only global admins can assign creator permissions")
  }

  const workspaceId = await backendCoreUtils.getWorkspaceIdFromCtx(ctx)
  if (!workspaceId) {
    ctx.throw(400, "Workspace id not set")
  }
  const prodWorkspaceId = db.getProdWorkspaceID(workspaceId)

  try {
    const tenantId = context.getTenantId()
    const invite = await cache.invite.getCode(code, tenantId)
    invite.info.apps ??= {}
    invite.info.apps[prodWorkspaceId] = role

    await cache.invite.updateCode(code, invite)
    ctx.body = { ...invite }
  } catch (e) {
    ctx.throw(400, "Invitation is not valid or has expired.")
  }
}

export const removeWorkspaceIdFromInvite = async (
  ctx: UserCtx<void, UpdateInviteResponse, { code: string }>
) => {
  const { code } = ctx.params

  const workspaceId = await backendCoreUtils.getWorkspaceIdFromCtx(ctx)
  if (!workspaceId) {
    ctx.throw(400, "Workspace id not set")
  }
  const prodWorkspaceId = db.getProdWorkspaceID(workspaceId)

  try {
    const tenantId = context.getTenantId()
    const invite = await cache.invite.getCode(code, tenantId)
    invite.info.apps ??= {}
    delete invite.info.apps[prodWorkspaceId]

    await cache.invite.updateCode(code, invite)
    ctx.body = { ...invite }
  } catch (e) {
    ctx.throw(400, "Invitation is not valid or has expired.")
  }
}

export const inviteAccept = async (
  ctx: Ctx<AcceptUserInviteRequest, AcceptUserInviteResponse>
) => {
  const { inviteCode, password, firstName, lastName, tenantId } =
    ctx.request.body
  const queryTenantId =
    typeof ctx.request.query.tenantId === "string"
      ? ctx.request.query.tenantId
      : undefined
  const resolvedTenantId = tenantId || queryTenantId
  try {
    await locks.doWithLock(
      {
        type: LockType.AUTO_EXTEND,
        name: LockName.PROCESS_USER_INVITE,
        resource: inviteCode,
        systemLock: true,
      },
      async () => {
        // info is an extension of the user object that was stored by global
        const { email, info } = await cache.invite.getCode(
          inviteCode,
          resolvedTenantId
        )
        const user = await tenancy.doInTenant(info.tenantId, async () => {
          const request: any = {
            firstName,
            lastName,
            password,
            email,
            tenantId: info.tenantId,
            ...users.deriveUserFieldsFromInvite(info),
          }

          const saved = await userSdk.save({ user: request })
          await events.user.inviteAccepted(saved)
          return saved
        })

        await cache.invite.deleteCode(inviteCode, resolvedTenantId)

        // make sure onboarding flow is cleared
        ctx.cookies.set(BpmStatusKey.ONBOARDING, BpmStatusValue.COMPLETED, {
          expires: new Date(0),
        })

        ctx.body = {
          _id: user._id!,
          _rev: user._rev!,
          email: user.email,
          tenantId: user.tenantId,
        }
      }
    )
  } catch (err: any) {
    if (err.code === APIWarningCode.USAGE_LIMIT_EXCEEDED) {
      // explicitly re-throw limit exceeded errors
      ctx.throw(400, err?.message || err)
    }
    console.warn("Error inviting user", err)
    ctx.throw(
      400,
      err?.message || err || "Unable to create new user, invitation invalid."
    )
  }
}

function setWorkspaceRole({
  user,
  workspaceId,
  role,
}: {
  user: User
  workspaceId: string
  role?: string
}) {
  const previousRole = user.roles[workspaceId]
  if (role) {
    user.roles[workspaceId] = role
  } else {
    delete user.roles[workspaceId]
  }

  if (previousRole === "CREATOR" && role !== "CREATOR" && user.builder?.apps) {
    user.builder.apps = user.builder.apps.filter(appId => appId !== workspaceId)
  }
  const creatorApps = Object.keys(user.roles).filter(
    appId => user.roles[appId] === "CREATOR"
  )
  if (creatorApps.length) {
    user.builder ??= {}
    user.builder.creator = true
    user.builder.apps = [
      ...new Set([...(user.builder.apps || []), ...creatorApps]),
    ]
  }
}

export const inviteUserToWorkspace = async (
  ctx: UserCtx<WorkspaceUserInviteRequest, WorkspaceUserInviteResponse>
) => {
  const { role, groupIds, promoteToAdmin, sendEmail } = ctx.request.body
  if (
    (role === "CREATOR" || promoteToAdmin || groupIds.length) &&
    !users.isAdmin(ctx.user)
  ) {
    ctx.throw(
      403,
      "Only global admins can assign creator permissions, admin permissions or groups"
    )
  }
  const appId = await backendCoreUtils.getWorkspaceIdFromCtx(ctx)
  if (!appId) {
    ctx.throw(400, "Workspace id not set")
  }
  if (!tenancy.isUserInWorkspaceTenant(appId)) {
    ctx.throw(403, "Workspace belongs to another tenant")
  }
  const workspaceId = db.getProdWorkspaceID(appId)
  const user = await userSdk.db.getUser(ctx.params.userId)
  const previousGroupIds = user.userGroups || []
  const resultingGroupIds = [...new Set([...previousGroupIds, ...groupIds])]
  const groups = resultingGroupIds.length
    ? await proDb.groups.getBulk(resultingGroupIds, { enriched: false })
    : []
  const workspaceGroups = groups.filter(
    group =>
      group.roles?.[workspaceId] || group.builder?.apps?.includes(workspaceId)
  )
  const alreadyAssigned =
    !!user.roles[workspaceId] ||
    users.isAdminOrBuilder(user, workspaceId) ||
    workspaceGroups.some(group => previousGroupIds.includes(group._id!))
  if (!role && !workspaceGroups.length) {
    ctx.throw(
      400,
      "A workspace role or a group with workspace access is required"
    )
  }
  if (promoteToAdmin) {
    user.admin = { global: true }
    user.builder = { ...user.builder, global: true }
  }
  if (role) {
    setWorkspaceRole({ user, workspaceId, role })
  }
  if (groupIds.length) {
    user.userGroups = resultingGroupIds
  }
  const saved = await userSdk.save({
    user,
    options: { currentUserId: ctx.user._id, hashPassword: false },
  })
  ctx.body = {}
  if (
    sendEmail &&
    !alreadyAssigned &&
    (saved.roles[workspaceId] || workspaceGroups.length)
  ) {
    try {
      await userSdk.sendWorkspaceInvitation({
        inviter: ctx.user,
        email: saved.email,
        workspaceId,
        canEdit:
          users.isAdminOrBuilder(saved, workspaceId) ||
          workspaceGroups.some(
            group =>
              group.builder?.apps?.includes(workspaceId) ||
              group.roles?.[workspaceId] === "CREATOR"
          ),
      })
    } catch (error) {
      console.error("Failed to send workspace invitation", error)
      ctx.body = { emailDeliveryFailed: true }
    }
  }
}

export const addUserToWorkspace = async (
  ctx: UserCtx<
    EditUserPermissionsResponse,
    SaveUserResponse,
    { userId: string; role: string }
  >
) => handleUserWorkspacePermission(ctx, ctx.params.userId, ctx.params.role)

export const removeUserFromWorkspace = async (
  ctx: UserCtx<
    EditUserPermissionsResponse,
    SaveUserResponse,
    { userId: string }
  >
) => handleUserWorkspacePermission(ctx, ctx.params.userId, undefined)

async function handleUserWorkspacePermission(
  ctx: UserCtx<EditUserPermissionsResponse, SaveUserResponse>,
  userId: string,
  role: string | undefined
) {
  if (role === "CREATOR" && !users.isAdmin(ctx.user)) {
    ctx.throw(403, "Only global admins can assign creator permissions")
  }
  const { _rev } = ctx.request.body
  if (!_rev) {
    ctx.throw(400, "rev is required")
  }

  const currentUserId = ctx.user?._id

  const workspaceId = await backendCoreUtils.getWorkspaceIdFromCtx(ctx)
  if (!workspaceId) {
    ctx.throw(400, "Workspace id not set")
  }
  const prodWorkspaceId = db.getProdWorkspaceID(workspaceId)

  const existingUser = await users.getById(userId)
  existingUser._rev = ctx.request.body._rev
  setWorkspaceRole({ user: existingUser, workspaceId: prodWorkspaceId, role })

  const user = await userSdk.db.save(existingUser, {
    currentUserId,
    hashPassword: false,
  })

  ctx.body = {
    _id: user._id!,
    _rev: user._rev!,
    email: user.email,
  }
}
