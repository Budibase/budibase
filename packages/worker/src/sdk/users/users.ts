import { posix } from "node:path"
import {
  cache,
  configs,
  db,
  docIds,
  events,
  tenancy,
  users as usersCore,
} from "@budibase/backend-core"
import {
  type ContextUser,
  PlatformEmailSubject,
  EmailTemplatePurpose,
  InviteUserRequest,
  InviteUsersRequest,
  InviteUsersResponse,
  type SaveUserOpts,
  type SaveSSOUserFunction,
  type User,
  type WorkspaceApp,
} from "@budibase/types"
import { sendEmail } from "../../utilities/email"
import {
  getInitialUserGroups,
  recordGroupChanges,
  validateGroupChanges,
} from "./groups"

export const save = async ({
  user,
  options,
}: {
  user: User
  options?: SaveUserOpts
}) => {
  const previousUser = user._id
    ? await tenancy.getGlobalDB().tryGet<User>(user._id)
    : undefined
  const isDefaultAssignment =
    !previousUser &&
    options?.assignDefaultGroup !== false &&
    !user.userGroups?.length
  if (isDefaultAssignment) {
    const userGroups = await getInitialUserGroups({
      userGroups: user.userGroups,
    })
    user = { ...user, ...(userGroups !== undefined && { userGroups }) }
  }
  const changes = await validateGroupChanges({
    userGroups: user.userGroups,
    previousGroups: previousUser?.userGroups,
    isDefaultAssignment,
  })
  const saved = await usersCore.UserDB.save(user, {
    ...options,
    assignDefaultGroup: false,
  })
  await recordGroupChanges({ changes, userIds: [saved._id!] })
  return saved
}

export const saveSSO: SaveSSOUserFunction = (user, options) =>
  save({ user, options })

const getPublishedApp = (
  workspaceId: string
): Promise<WorkspaceApp | undefined> =>
  db.doWithDB(workspaceId, async workspaceDb => {
    const { rows } = await workspaceDb.allDocs<WorkspaceApp>(
      docIds.getWorkspaceAppParams(null, { include_docs: true })
    )
    const apps = rows.flatMap(({ doc }) => (doc && !doc.disabled ? [doc] : []))
    return apps.find(app => app.isDefault) ?? apps[0]
  })

export const sendWorkspaceInvitation = async ({
  inviter,
  email,
  workspaceId,
  canEdit,
}: {
  inviter: ContextUser
  email: string
  workspaceId: string
  canEdit: boolean
}) => {
  const devId = db.getDevWorkspaceID(workspaceId)
  const workspace = await cache.workspace.getWorkspaceMetadata(
    canEdit ? devId : workspaceId
  )
  const metadata =
    !canEdit && !("name" in workspace)
      ? await cache.workspace.getWorkspaceMetadata(devId)
      : workspace
  if (!("name" in metadata)) {
    throw new Error("Workspace metadata unavailable")
  }
  let path: string | undefined
  if (canEdit) {
    path = `/builder/workspace/${devId}/home`
  } else if ("url" in workspace && workspace.url) {
    const app = await getPublishedApp(workspaceId)
    if (app) {
      path = posix.join("/app", workspace.url, app.url).replace(/\/$/, "")
    }
  }
  const baseUrl = await configs.getPlatformUrl()
  const workspaceUrl =
    path && tenancy.addTenantToUrl(`${baseUrl.replace(/\/$/, "")}${path}`)
  const inviterName =
    [inviter.firstName, inviter.lastName].filter(Boolean).join(" ") ||
    inviter.email
  await sendEmail(email, EmailTemplatePurpose.WORKSPACE_INVITATION, {
    subject: `You've been added to ${metadata.name}`,
    workspaceInvite: {
      inviter: inviterName,
      workspaceName: metadata.name,
      workspaceUrl,
    },
  })
}

export async function invite(
  users: InviteUsersRequest
): Promise<InviteUsersResponse> {
  const response: InviteUsersResponse = {
    successful: [],
    unsuccessful: [],
  }

  const matchedEmails = await usersCore.searchExistingEmails(
    users.map(u => u.email)
  )
  const newUsers: InviteUserRequest[] = []

  // separate duplicates from new users
  for (let user of users) {
    if (matchedEmails.includes(user.email.toLowerCase())) {
      // This "Unavailable" is load bearing. The tests and frontend both check for it
      // specifically
      response.unsuccessful.push({ email: user.email, reason: "Unavailable" })
    } else {
      newUsers.push(user)
    }
  }
  // overwrite users with new only
  users = newUsers

  // send the emails for new users
  const tenantId = tenancy.getTenantId()
  for (let user of users) {
    try {
      await validateGroupChanges({ userGroups: user.userInfo?.userGroups })
    } catch (e) {
      response.unsuccessful.push({
        email: user.email,
        reason: e instanceof Error ? e.message : "Invalid user groups",
      })
      continue
    }
    try {
      let userInfo = user.userInfo
      if (!userInfo) {
        userInfo = {}
      }
      userInfo.tenantId = tenantId
      await sendEmail(user.email, EmailTemplatePurpose.INVITATION, {
        subjectTemplate: PlatformEmailSubject.INVITATION,
        info: userInfo,
      })
      response.successful.push({ email: user.email })
      await events.user.invited(user.email)
    } catch (e) {
      console.error(`Failed to send email invitation email=${user.email}`, e)
      response.unsuccessful.push({
        email: user.email,
        reason: "Failed to send email",
      })
    }
  }

  return response
}
