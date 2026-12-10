import {
  Account,
  AnyDocument,
  BulkUserCreated,
  BulkUserDeleted,
  isSSOAccount,
  isSSOUser,
  PlatformUserById,
  PlatformUserBySsoId,
  SaveUserOpts,
  User,
  UserGroup,
  UserIdentifier,
  UserStatus,
} from "@budibase/types"
import * as accountSdk from "../accounts"
import * as cache from "../cache"
import { getGlobalDB, getIdentity, getTenantId } from "../context"
import * as dbUtils from "../db"
import { getUsersByWorkspaceParams } from "../docIds/params"
import env from "../environment"
import { EmailUnavailableError, HTTPError } from "../errors"
import * as platform from "../platform"
import { validatePassword } from "../security"
import * as sessions from "../security/sessions"
import { compare, hash } from "../utils"
import * as eventHelpers from "./events"
import {
  getFirstPlatformUser,
  getPlatformUsers,
  searchExistingEmails,
} from "./lookup"
import * as usersCore from "./users"
import {
  creatorsInList,
  getAccountHolderFromUsers,
  isAdmin,
  isCreatorAsync,
  validateUniqueUser,
} from "./utils"

type QuotaUpdateFn = (
  change: number,
  creatorsChange: number,
  cb?: () => Promise<any>
) => Promise<any>
type GroupUpdateFn = (groupId: string, userIds: string[]) => Promise<any>
type FeatureFn = () => Promise<Boolean>
type GroupGetFn = (ids: string[]) => Promise<UserGroup[]>
type GroupBuildersFn = (user: User) => Promise<string[]>
type GetDefaultGroupFn = () => Promise<UserGroup | undefined>
type QuotaFns = { addUsers: QuotaUpdateFn; removeUsers: QuotaUpdateFn }
type GroupFns = {
  addUsers: GroupUpdateFn
  getBulk: GroupGetFn
  getGroupBuilderAppIds: GroupBuildersFn
  getDefaultGroup?: GetDefaultGroupFn
}
type CreateAdminUserOpts = {
  password?: string
  ssoId?: string
  hashPassword?: boolean
  requirePassword?: boolean
  skipPasswordValidation?: boolean
  firstName?: string
  lastName?: string
}
type FeatureFns = { isSSOEnforced: FeatureFn }

const bulkDeleteProcessing = async (dbUser: User) => {
  const userId = dbUser._id as string
  await platform.users.removeUser(dbUser)
  await eventHelpers.handleDeleteEvents(dbUser)
  await cache.user.invalidateUser(userId)
  await sessions.invalidateSessions(userId, { reason: "bulk-deletion" })
}

export class UserDB {
  static quotas: QuotaFns
  static groups: GroupFns
  static features: FeatureFns

  static init(quotaFns: QuotaFns, groupFns: GroupFns, featureFns: FeatureFns) {
    UserDB.quotas = quotaFns
    UserDB.groups = groupFns
    UserDB.features = featureFns
  }

  static async isPreventPasswordActions(user: User, account?: Account) {
    // when in maintenance mode we allow sso users with the admin role
    // to perform any password action - this prevents lockout
    if (env.ENABLE_SSO_MAINTENANCE_MODE && isAdmin(user)) {
      return false
    }

    // SSO is enforced for all users
    if (await UserDB.features.isSSOEnforced()) {
      return true
    }

    // Check local sso
    if (isSSOUser(user)) {
      return true
    }

    // Check account sso
    if (!account) {
      account = await accountSdk.getAccountByTenantId(getTenantId())
    }
    return !!(account && account.email === user.email && isSSOAccount(account))
  }

  static async buildUser(
    user: User,
    opts: SaveUserOpts = {
      hashPassword: true,
      requirePassword: true,
    },
    tenantId: string,
    dbUser?: User,
    account?: Account
  ): Promise<User> {
    let { password, _id } = user

    // don't require a password if the db user doesn't already have one
    if (dbUser && !dbUser.password) {
      opts.requirePassword = false
    }

    const passwordChanged = !!password && password !== dbUser?.password
    let isCurrentPassword = false
    if (
      dbUser?.forceResetPassword &&
      user.forceResetPassword === false &&
      passwordChanged &&
      password &&
      dbUser.password
    ) {
      isCurrentPassword = await compare(password, dbUser.password)
    }
    if (
      dbUser?.forceResetPassword &&
      user.forceResetPassword === false &&
      (!passwordChanged || isCurrentPassword)
    ) {
      throw new HTTPError(
        "A new password must be supplied when completing a forced reset.",
        400
      )
    }

    let hashedPassword
    if (passwordChanged) {
      if (await UserDB.isPreventPasswordActions(user, account)) {
        throw new HTTPError("Password change is disabled for this user", 400)
      }

      if (!opts.skipPasswordValidation) {
        const passwordValidation = validatePassword(password, {
          enforceRegex: !opts.skipPasswordRegexValidation,
        })
        if (!passwordValidation.valid) {
          throw new HTTPError(passwordValidation.error, 400)
        }
      }

      hashedPassword = opts.hashPassword ? await hash(password) : password
    } else if (dbUser) {
      hashedPassword = dbUser.password
    }

    // passwords are never required if sso is enforced
    const requirePasswords =
      opts.requirePassword && !(await UserDB.features.isSSOEnforced())
    if (!hashedPassword && requirePasswords) {
      throw "Password must be specified."
    }

    _id = _id || dbUtils.generateGlobalUserID()

    const fullUser: User = {
      createdAt: Date.now(),
      ...dbUser,
      ...user,
      _id,
      password: hashedPassword,
      tenantId,
    }
    if (fullUser.builder) {
      const { allWorkspaces, ...builder } = fullUser.builder
      if (allWorkspaces && !dbUser?.builder?.allWorkspaces) {
        throw new HTTPError(
          "All-workspace builder access is reserved for migrated Developers.",
          403
        )
      }
      fullUser.builder =
        dbUser?.builder?.allWorkspaces &&
        builder.creator !== false &&
        !isAdmin(fullUser)
          ? { ...builder, creator: true, allWorkspaces: true }
          : builder
    }
    // make sure the roles object is always present
    if (!fullUser.roles) {
      fullUser.roles = {}
    }
    // add the active status to a user if it's not provided
    if (fullUser.status == null) {
      fullUser.status = UserStatus.ACTIVE
    }

    return fullUser
  }

  static async allUsers() {
    const db = getGlobalDB()
    const response = await db.allDocs<User>(
      dbUtils.getGlobalUserParams(null, {
        include_docs: true,
      })
    )
    return response.rows.map(row => row.doc!)
  }

  static async countUsersByWorkspace(workspaceId: string) {
    if (typeof workspaceId !== "string" || !workspaceId) {
      throw new Error("Must provide a string based workspace ID")
    }
    const response = await dbUtils.queryGlobalViewRaw<User>(
      dbUtils.ViewName.USER_BY_WORKSPACE,
      getUsersByWorkspaceParams(workspaceId, {
        include_docs: false,
      })
    )
    return {
      userCount: response.rows.length,
    }
  }

  static async getUsersByAppAccess(opts: { appId?: string; limit?: number }) {
    let response: User[] = await usersCore.searchGlobalUsersByAppAccess(
      opts.appId,
      { limit: opts.limit || 50 }
    )
    return response
  }

  static async getUserByEmail(email: string) {
    return usersCore.getGlobalUserByEmail(email)
  }

  /**
   * Gets a user by ID from the global database, based on the current tenancy.
   */
  static async getUser(userId: string) {
    if (
      !userId.startsWith(`${dbUtils.DocumentType.USER}${dbUtils.SEPARATOR}`)
    ) {
      throw new HTTPError("User not found", 404)
    }
    const user = await usersCore.getById(userId)
    if (user) {
      delete user.password
    }
    return user
  }

  static async bulkGet(userIds: string[]) {
    return await usersCore.bulkGetGlobalUsersById(userIds)
  }

  static async bulkUpdate(users: User[]) {
    const response = await usersCore.bulkUpdateGlobalUsers(users)
    await cache.user.invalidateUsers(users.map(user => user._id!))
    return response
  }

  static async save(user: User, opts: SaveUserOpts = {}): Promise<User> {
    // default booleans to true
    if (opts.hashPassword == null) {
      opts.hashPassword = true
    }
    if (opts.requirePassword == null) {
      opts.requirePassword = true
    }
    const tenantId = getTenantId()
    const db = getGlobalDB()

    const { email, _id, userGroups = [], roles } = user

    if (!email && !_id) {
      throw new Error("_id or email is required")
    }

    let dbUser: User | undefined
    if (_id) {
      // try to get existing user from db
      try {
        dbUser = await usersCore.getById(_id)
        if (email && dbUser.email !== email && !opts.allowChangingEmail) {
          throw new Error("Email address cannot be changed")
        }
      } catch (e: any) {
        if (e.status !== 404) {
          throw e
        }
        if (!opts.allowSsoProviderUserId) {
          throw new Error("User ID cannot be supplied when creating a user")
        }
      }
    }

    if (!dbUser && email) {
      // no id was specified - load from email instead
      dbUser = await usersCore.getGlobalUserByEmail(email)
      if (dbUser && dbUser._id !== _id) {
        throw new EmailUnavailableError(email)
      }
    }

    const isNewUser = !dbUser
    const isEmailChanging = !!dbUser && !!email && dbUser.email !== email
    const shouldValidateUniqueUser =
      !opts.isAccountHolder && !!email && (isNewUser || isEmailChanging)

    // For new users, resolve effective group assignment before creator quota
    // calculation so creator-by-group users are counted correctly.
    let groupIdsToAssign = [...userGroups]
    if (
      isNewUser &&
      groupIdsToAssign.length === 0 &&
      opts.assignDefaultGroup !== false
    ) {
      const defaultGroup = await UserDB.groups.getDefaultGroup?.()
      if (defaultGroup?._id) {
        groupIdsToAssign = [defaultGroup._id]
      }
    }

    let change = 1
    let creatorsChange = 0
    if (opts.isAccountHolder || dbUser) {
      change = 0
      creatorsChange = 1
    }

    if (dbUser) {
      let updatedUser = { ...dbUser, ...user }
      if (opts.currentUserId === dbUser._id) {
        updatedUser = usersCore.cleanseUserObject(updatedUser, dbUser) as User
      }
      const [isDbUserCreator, isUserCreator] = await creatorsInList([
        dbUser,
        updatedUser,
      ])
      creatorsChange = Number(isUserCreator) - Number(isDbUserCreator)
    } else if (!opts.isAccountHolder) {
      const userForCreatorCheck =
        groupIdsToAssign.length > 0
          ? { ...user, userGroups: groupIdsToAssign }
          : user
      creatorsChange = (await creatorsInList([userForCreatorCheck]))[0] ? 1 : 0
    }

    const saveUser = async () => {
      if (shouldValidateUniqueUser) {
        await validateUniqueUser(email, tenantId)
      }

      let builtUser = await UserDB.buildUser(user, opts, tenantId, dbUser)
      // don't allow a user to update its own roles/perms
      if (opts.currentUserId && opts.currentUserId === dbUser?._id) {
        builtUser = usersCore.cleanseUserObject(builtUser, dbUser) as User
      }

      if (!dbUser && roles?.length) {
        builtUser.roles = { ...roles }
      }

      // make sure we set the _id field for a new user
      // Also if this is a new user, associate groups with them
      const groupPromises = []
      if (isNewUser) {
        if (groupIdsToAssign.length > 0) {
          builtUser.userGroups = groupIdsToAssign
        }
        for (let groupId of groupIdsToAssign) {
          groupPromises.push(UserDB.groups.addUsers(groupId, [builtUser._id!]))
        }
      }

      try {
        // save the user to db
        let response = await db.put(builtUser)
        builtUser._rev = response.rev

        await eventHelpers.handleSaveEvents(builtUser, dbUser)
        if (dbUser && builtUser.email !== dbUser.email) {
          // Remove the plaform email reference if the email changed
          await platform.users.removeUser({ email: dbUser.email } as User)
        }

        await platform.users.addUser(
          tenantId,
          builtUser._id!,
          builtUser.email,
          builtUser.ssoId
        )
        await cache.user.invalidateUser(response.id)

        await Promise.all(groupPromises)

        // finally returned the saved user from the db
        return db.get(builtUser._id!)
      } catch (err: any) {
        if (err.status === 409) {
          throw "User exists already"
        } else {
          throw err
        }
      }
    }
    return UserDB.quotas.addUsers(change, creatorsChange, saveUser)
  }

  static async bulkCreate(
    newUsersRequested: User[],
    groups?: string[],
    opts: Pick<SaveUserOpts, "assignDefaultGroup"> = {}
  ): Promise<BulkUserCreated> {
    const tenantId = getTenantId()

    let usersToSave: Promise<User>[] = []
    let newUsers: User[] = []
    let newCreators: User[] = []

    const emails = newUsersRequested.map((user: User) => user.email)
    const existingEmails = await searchExistingEmails(emails)
    const unsuccessful: { email: string; reason: string }[] = []
    const hasExplicitGroups = !!groups?.length
    let groupIdsToAssign = hasExplicitGroups ? [...groups] : []
    if (!hasExplicitGroups && opts.assignDefaultGroup !== false) {
      const defaultGroup = await UserDB.groups.getDefaultGroup?.()
      if (defaultGroup?._id) {
        groupIdsToAssign = [defaultGroup._id]
      }
    }

    for (const newUser of newUsersRequested) {
      const duplicateUser = newUsers.find(
        user => user.email.toLowerCase() === newUser.email.toLowerCase()
      )
      const userExists = existingEmails.includes(newUser.email.toLowerCase())
      if (duplicateUser || userExists) {
        unsuccessful.push({ email: newUser.email, reason: `Unavailable` })
        continue
      }
      if (newUser._id) {
        unsuccessful.push({
          email: newUser.email,
          reason: "User ID cannot be supplied when creating a user",
        })
        continue
      }
      newUser.userGroups = [...groupIdsToAssign]
      newUsers.push(newUser)
      if (await isCreatorAsync(newUser)) {
        newCreators.push(newUser)
      }
    }

    const account = await accountSdk.getAccountByTenantId(tenantId)
    const isSSOEnforced = await UserDB.features.isSSOEnforced()

    return UserDB.quotas.addUsers(
      newUsers.length,
      newCreators.length,
      async () => {
        for (const user of newUsers) {
          if (isSSOEnforced) {
            delete user.password
          }

          usersToSave.push(
            UserDB.buildUser(
              user,
              {
                hashPassword: true,
                requirePassword: !isSSOEnforced,
                skipPasswordRegexValidation: user.forceResetPassword === true,
              },
              tenantId,
              undefined,
              account
            )
          )
        }

        const usersToBulkSave = await Promise.all(usersToSave)
        await usersCore.bulkUpdateGlobalUsers(usersToBulkSave)

        // Post-processing of bulk added users, e.g. events and cache operations
        for (const user of usersToBulkSave) {
          // TODO: Refactor to bulk insert users into the info db
          // instead of relying on looping tenant creation
          await platform.users.addUser(tenantId, user._id!, user.email)
          await eventHelpers.handleSaveEvents(user, undefined, account)
        }

        const saved = usersToBulkSave.map(user => {
          return {
            _id: user._id,
            email: user.email,
          }
        })

        // now update the groups
        if (Array.isArray(saved) && groupIdsToAssign.length) {
          const groupPromises = []
          const createdUserIds = saved.map(user => user._id!)
          for (let groupId of groupIdsToAssign) {
            groupPromises.push(UserDB.groups.addUsers(groupId, createdUserIds))
          }
          await Promise.all(groupPromises)
        }

        return {
          successful: saved,
          unsuccessful,
        }
      }
    )
  }

  static async bulkDelete(
    users: Array<UserIdentifier>
  ): Promise<BulkUserDeleted> {
    const db = getGlobalDB()

    const response: BulkUserDeleted = {
      successful: [],
      unsuccessful: [],
    }

    // remove the account holder from the delete request if present
    const accountHolder = await getAccountHolderFromUsers(users)
    if (accountHolder) {
      users = users.filter(u => u.userId !== accountHolder.userId)
      // mark user as unsuccessful
      response.unsuccessful.push({
        _id: accountHolder.userId,
        email: accountHolder.email,
        reason: "Account holder cannot be deleted",
      })
    }

    // Get users and delete
    const allDocsResponse = await db.allDocs<User>({
      include_docs: true,
      keys: users.map(u => u.userId),
    })
    const usersToDelete = allDocsResponse.rows.map(user => {
      return user.doc!
    })

    // Delete from DB
    const toDelete = usersToDelete.map(user => ({
      ...user,
      _deleted: true,
    }))
    const dbResponse = await usersCore.bulkUpdateGlobalUsers(toDelete)

    const creatorsEval = await creatorsInList(usersToDelete)
    const creatorsToDeleteCount = creatorsEval.filter(creator => creator).length

    const ssoUsersToDelete: AnyDocument[] = []
    for (let user of usersToDelete) {
      const platformUser = (await getFirstPlatformUser(
        user._id!
      )) as PlatformUserById
      const ssoId = platformUser.ssoId
      if (ssoId) {
        // Need to get the _rev of the SSO user doc to delete it. The view also returns docs that have the ssoId property, so we need to ignore those.
        const ssoUsers = (await getPlatformUsers(
          ssoId
        )) as PlatformUserBySsoId[]
        ssoUsers
          .filter(user => user.ssoId == null)
          .forEach(user => {
            ssoUsersToDelete.push({
              ...user,
              _deleted: true,
            })
          })
      }
      await bulkDeleteProcessing(user)
    }

    // Delete any associated SSO user docs
    await platform.getPlatformDB().bulkDocs(ssoUsersToDelete)

    await UserDB.quotas.removeUsers(toDelete.length, creatorsToDeleteCount)

    // Build Response
    // index users by id
    const userIndex: { [key: string]: User } = {}
    usersToDelete.reduce((prev, current) => {
      prev[current._id!] = current
      return prev
    }, userIndex)

    // add the successful and unsuccessful users to response
    dbResponse.forEach(item => {
      const email = userIndex[item.id].email
      if (item.ok) {
        response.successful.push({ _id: item.id, email })
      } else {
        response.unsuccessful.push({
          _id: item.id,
          email,
          reason: "Database error",
        })
      }
    })

    return response
  }

  static async destroy(id: string) {
    const db = getGlobalDB()
    const dbUser = (await db.get(id)) as User
    const userId = dbUser._id as string

    if (!env.SELF_HOSTED && !env.DISABLE_ACCOUNT_PORTAL) {
      // root account holder can't be deleted from inside budibase
      const email = dbUser.email
      const account = await accountSdk.getAccount(email)
      if (account) {
        if (dbUser.userId === getIdentity()!._id) {
          throw new HTTPError('Please visit "Account" to delete this user', 400)
        } else {
          throw new HTTPError("Account holder cannot be deleted", 400)
        }
      }
    }

    await platform.users.removeUser(dbUser)

    await db.remove(userId, dbUser._rev!)

    const creatorsToDelete = (await isCreatorAsync(dbUser)) ? 1 : 0
    await UserDB.quotas.removeUsers(1, creatorsToDelete)
    await eventHelpers.handleDeleteEvents(dbUser)
    await cache.user.invalidateUser(userId)
    await sessions.invalidateSessions(userId, { reason: "deletion" })
  }

  static async createAdminUser(
    email: string,
    tenantId: string,
    opts?: CreateAdminUserOpts
  ) {
    const password = opts?.password
    const user: User = {
      email: email,
      password,
      createdAt: Date.now(),
      roles: {},
      admin: {
        global: true,
      },
      tenantId,
      firstName: opts?.firstName,
      lastName: opts?.lastName,
    }
    if (opts?.ssoId) {
      user.ssoId = opts.ssoId
    }
    // always bust checklist beforehand, if an error occurs but can proceed, don't get
    // stuck in a cycle
    await cache.bustCache(cache.CacheKey.CHECKLIST)
    return await UserDB.save(user, {
      hashPassword: opts?.hashPassword,
      requirePassword: opts?.requirePassword,
      skipPasswordValidation: opts?.skipPasswordValidation,
      isAccountHolder: true,
    })
  }

  static async getGroups(groupIds: string[]) {
    return await this.groups.getBulk(groupIds)
  }

  static async getGroupBuilderAppIds(user: User) {
    return await this.groups.getGroupBuilderAppIds(user)
  }
}
