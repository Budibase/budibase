import { context, db, env, events, utils } from "@budibase/backend-core"
import { structures } from "@budibase/backend-core/tests"
import { DocumentType, type Workspace } from "@budibase/types"
import { WorkspaceStatus } from "../../db/utils"
import "./setupWorkspaceFixtures"

/** Seeds dev and prod workspace metadata for tests that operate on CouchDB directly. */
export default class WorkspaceFixture {
  private workspaceId?: string

  async create() {
    if (this.workspaceId) {
      throw new Error(
        "Destroy the previous workspace fixture before creating another"
      )
    }

    const tenantId = structures.tenant.id()
    this.workspaceId = db.generateWorkspaceID(tenantId)

    const workspace: Workspace = {
      _id: DocumentType.WORKSPACE_METADATA,
      appId: this.workspaceId,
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
    await db.getDB(this.workspaceId).put(workspace)
  }

  getProdWorkspaceId() {
    if (!this.workspaceId) {
      throw new Error("Create the workspace fixture before using it")
    }
    return this.workspaceId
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

  destroy = async () => {
    const workspaceId = this.workspaceId
    if (!workspaceId) {
      return
    }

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
    this.workspaceId = undefined
  }
}
