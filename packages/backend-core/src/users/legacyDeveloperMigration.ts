import { Document, LockName, LockType, User } from "@budibase/types"
import { TTL, withCache } from "../cache/generic"
import { migrateInvitePermissions } from "../cache/invite"
import { invalidateUsers } from "../cache/user"
import {
  doInTenant,
  getCurrentContext,
  getGlobalDB,
  getTenantId,
} from "../context"
import { getAllWorkspaces } from "../db/utils"
import { getProdWorkspaceID } from "../docIds/conversions"
import { getGlobalUserParams } from "../docIds/params"
import { user as userEvents } from "../events"
import { doWithLock } from "../redis/redlockImpl"
import { bulkGetGlobalUsersById } from "./users"

const MIGRATION_ID = "migrate-legacy-developers"
const MIGRATION_DOC_ID = `migration_${MIGRATION_ID}`
const BATCH_SIZE = 100

interface LegacyUser extends Omit<User, "tenantId"> {
  tenantId?: string
  builder?: NonNullable<User["builder"]> & { global?: boolean }
}

interface MigrationState extends Document {
  _id: string
  workspaceIds?: string[]
  pendingUserIds?: string[]
  pendingSyncIds?: string[]
  complete?: boolean
}

async function migrateTenant() {
  const db = getGlobalDB()
  const tenantId = getTenantId()
  const state = (await db.tryGet<MigrationState>(MIGRATION_DOC_ID)) || {
    _id: MIGRATION_DOC_ID,
  }
  if (state.complete) {
    return
  }

  const checkpoint = async () => {
    const { rev } = await db.put(state)
    state._rev = rev
  }
  const finishBatch = async () => {
    const userIds = state.pendingUserIds
    if (!userIds?.length) {
      return
    }
    await invalidateUsers(userIds)
    const users = state.pendingSyncIds?.length
      ? await bulkGetGlobalUsersById(state.pendingSyncIds)
      : []
    for (const user of users) {
      if (!user.builder || !("global" in user.builder)) {
        await userEvents.updated(user)
      }
    }
    delete state.pendingUserIds
    delete state.pendingSyncIds
    await checkpoint()
  }

  await finishBatch()
  const userParams = getGlobalUserParams(null, { include_docs: true })
  let lastUserId: string | undefined
  while (true) {
    const { rows } = await db.allDocs<LegacyUser>({
      ...userParams,
      ...(lastUserId ? { startkey: lastUserId } : {}),
      limit: BATCH_SIZE + 1,
    })
    const page = rows.filter(row => row.id !== lastUserId)
    if (!page.length) {
      break
    }
    lastUserId = page[page.length - 1].id
    const updates: User[] = []
    const syncIds: string[] = []
    for (const { doc: user } of page) {
      if (
        !user?.builder ||
        typeof user.builder !== "object" ||
        !("global" in user.builder)
      ) {
        continue
      }
      const { global, ...builder } = user.builder
      if (global === true && !user.admin?.global) {
        builder.creator = true
        builder.allWorkspaces = true
      }
      // Global users created before multi-tenancy have no tenantId.
      updates.push({ ...user, tenantId: user.tenantId ?? tenantId, builder })
      if (global) {
        syncIds.push(user._id!)
      }
    }
    if (!updates.length) {
      continue
    }
    // Record follow-up work before writing any user documents.
    state.pendingUserIds = updates.map(user => user._id!)
    state.pendingSyncIds = syncIds
    await checkpoint()
    const result = await db.bulkDocs(updates)
    const failed = result.find(update => update.error)
    if (failed) {
      throw new Error(
        `Failed to migrate Developer permissions for ${failed.id}`
      )
    }
    await finishBatch()
  }

  await migrateInvitePermissions(async info => {
    if (!info.builder || !("global" in info.builder)) {
      return info
    }

    const { global, ...builder } = info.builder
    if (!global || info.admin?.global) {
      return { ...info, builder }
    }

    if (!state.workspaceIds) {
      const ids = await getAllWorkspaces({ idsOnly: true })
      state.workspaceIds = Array.from(new Set(ids.map(getProdWorkspaceID)))
      await checkpoint()
    }
    const apps = Array.from(
      new Set([...state.workspaceIds, ...(builder.apps || [])])
    )
    return {
      ...info,
      builder: { creator: true, apps },
      apps: {
        ...info.apps,
        ...Object.fromEntries(apps.map(id => [id, "CREATOR"])),
      },
    }
  })
  state.complete = true
  delete state.workspaceIds
  await checkpoint()
}

export const migrateLegacyDevelopers = async (tenantId: string) => {
  // The workspace migration processor runs the backfill before locking context.
  if (getCurrentContext()?.isMigrating && getTenantId() === tenantId) {
    return
  }

  await doInTenant(tenantId, () =>
    withCache(MIGRATION_ID, TTL.ONE_DAY, async () => {
      const state = await getGlobalDB().tryGet<MigrationState>(MIGRATION_DOC_ID)
      if (!state?.complete) {
        await doWithLock(
          {
            name: LockName.MIGRATIONS,
            resource: MIGRATION_ID,
            type: LockType.AUTO_EXTEND,
          },
          migrateTenant
        )
      }
      return true
    })
  )
}
