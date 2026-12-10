import { context, db, env, events, utils } from "@budibase/backend-core"
import { structures } from "@budibase/backend-core/tests"
import { DocumentType, type User, type Workspace } from "@budibase/types"
import { WorkspaceStatus } from "../../db/utils"
import "./setupWorkspaceFixtures"

/** Seeds dev and prod workspace metadata for SDK and database tests. */
export default class WorkspaceFixture {
  private workspace?: {
    workspaceId: string
    tenantId: string
    ownsTenant: boolean
  }

  async create({ tenantId: sharedTenantId }: { tenantId?: string } = {}) {
    if (this.workspace) {
      throw new Error(
        "Destroy the previous workspace fixture before creating another"
      )
    }

    const tenantId = sharedTenantId || structures.tenant.id()
    const workspaceId = db.generateWorkspaceID(tenantId)
    this.workspace = { workspaceId, tenantId, ownsTenant: !sharedTenantId }

    const workspace: Workspace = {
      _id: DocumentType.WORKSPACE_METADATA,
      appId: workspaceId,
      type: "app",
      version: env.VERSION,
      componentLibraries: [],
      name: "Test workspace",
      url: undefined,
      template: undefined,
      instance: { _id: utils.newid() },
      tenantId,
      status: WorkspaceStatus.DEPLOYED,
    }
    const devId = this.getDevWorkspaceId()
    await db.getDB(devId).put<Workspace>({
      ...workspace,
      appId: devId,
      status: WorkspaceStatus.DEV,
    })
    await db.getDB(workspaceId).put(workspace)
  }

  private getWorkspace() {
    if (!this.workspace) {
      throw new Error("Create the workspace fixture before using it")
    }
    return this.workspace
  }

  getTenantId() {
    return this.getWorkspace().tenantId
  }

  getProdWorkspaceId() {
    return this.getWorkspace().workspaceId
  }

  getDevWorkspaceId() {
    return db.getDevWorkspaceID(this.getProdWorkspaceId())
  }

  doInContext<T>({
    workspaceId = this.getProdWorkspaceId(),
    task,
  }: {
    workspaceId?: string
    task: () => T
  }): Promise<T> {
    return context.doInWorkspaceContext(workspaceId, task)
  }

  doInProd<T>(task: () => T) {
    return this.doInContext({ task })
  }

  doInDev<T>(task: () => T) {
    return this.doInContext({ workspaceId: this.getDevWorkspaceId(), task })
  }

  async seedUser(profile: Partial<User> = {}) {
    const tenantId = this.getTenantId()
    const _id = profile._id ?? db.generateGlobalUserID()
    const {
      userId: _userId,
      password: _password,
      ...user
    } = structures.users.user({
      builder: { global: true },
      admin: { global: false },
      roles: {},
      ...profile,
      _id,
      tenantId,
    })
    const { rev } = await db.getDB(context.getGlobalDBName(tenantId)).put(user)
    return { ...user, _id, _rev: rev }
  }

  destroy = async () => {
    if (!this.workspace) {
      return
    }
    const { workspaceId, tenantId, ownsTenant } = this.workspace

    await events.platformActions.doWithActionsWorkspaceDeletionLock({
      workspaceId,
      task: async () => {
        for (const name of [
          db.getDevWorkspaceID(workspaceId),
          workspaceId,
          events.platformActions.getActionsDbName(workspaceId),
        ]) {
          await db.getDB(name, { skip_setup: true }).destroy()
        }
      },
    })
    if (ownsTenant) {
      for (const name of [
        context.getRequestsDBName(tenantId),
        context.getGlobalDBName(tenantId),
      ]) {
        await db.getDB(name, { skip_setup: true }).destroy()
      }
    }
    this.workspace = undefined
  }
}
