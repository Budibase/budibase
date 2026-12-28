import { createWebsocket } from "@budibase/frontend-core"
import { notifyWorkspaceReady } from "./workspaceReady"
import {
  builderStore,
  automationStore,
  userStore,
  workspaceStore,
  themeStore,
  navigationStore,
  deploymentStore,
  snippets,
  datasources,
  tables,
  roles,
  workspaceAppStore,
  workspaceDeploymentStore,
} from "@/stores/builder"
import { get } from "svelte/store"
import { auth, workspacesStore } from "@/stores/portal"
import { screenStore } from "./screens"
import { SocketEvent, BuilderSocketEvent, helpers } from "@budibase/shared-core"
import { notifications } from "@budibase/bbui"
import {
  Automation,
  type AutomationTestProgressEvent,
  Datasource,
  Role,
  Table,
  UIUser,
  Screen,
  WorkspaceApp,
} from "@budibase/types"

export const createBuilderWebsocket = (appId: string) => {
  const socket = createWebsocket("/socket/builder")

  // Built-in events
  socket.on("connect", () => {
    socket.emit(
      BuilderSocketEvent.SelectApp,
      { appId },
      ({ users }: { users: UIUser[] }) => {
        userStore.init(users)
        notifyWorkspaceReady(socket)
      }
    )
  })
  socket.on("connect_error", err => {
    console.error("Failed to connect to builder websocket:", err.message)
  })
  socket.on("disconnect", () => {
    userStore.reset()
  })

  // User events
  socket.onOther(SocketEvent.UserUpdate, ({ user }: { user: UIUser }) => {
    userStore.updateUser(user)
  })
  socket.onOther(
    SocketEvent.UserDisconnect,
    ({ sessionId }: { sessionId: string }) => {
      userStore.removeUser(sessionId)
    }
  )
  socket.onOther(
    BuilderSocketEvent.LockTransfer,
    ({ userId }: { userId: string }) => {
      if (userId === get(auth)?.user?._id) {
        workspaceStore.update(state => ({
          ...state,
          hasLock: true,
        }))
      }
    }
  )

  // Data section events
  socket.onOther(
    BuilderSocketEvent.TableChange,
    ({ id, table }: { id: string; table: Table }) => {
      tables.replaceTable(id, table)
    }
  )
  socket.onOther(
    BuilderSocketEvent.DatasourceChange,
    ({ id, datasource }: { id: string; datasource: Datasource | null }) => {
      datasources.replaceDatasource(id, datasource || undefined)
    }
  )
  socket.onOther(BuilderSocketEvent.DatasourceInvalidated, async () => {
    try {
      await datasources.fetch()
    } catch (error) {
      console.error("Failed to reload datasources", error)
    }
  })

  // Role events
  socket.onOther(
    BuilderSocketEvent.RoleChange,
    ({ id, role }: { id: string; role: Role }) => {
      roles.replace(id, role)
    }
  )

  // Design section events
  socket.onOther(
    BuilderSocketEvent.ScreenChange,
    ({ id, screen }: { id: string; screen: Screen }) => {
      screenStore.replace(id, screen)
    }
  )

  // App events
  socket.on(
    BuilderSocketEvent.WorkspaceAppChange,
    ({ id, workspaceApp }: { id: string; workspaceApp: WorkspaceApp }) => {
      workspaceAppStore.replaceDatasource(id, workspaceApp)
    }
  )

  socket.onOther(
    BuilderSocketEvent.AppMetadataChange,
    ({ metadata }: { metadata: any }) => {
      workspaceStore.syncMetadata(metadata)
      themeStore.syncMetadata(metadata)
      navigationStore.syncMetadata(metadata)
      snippets.syncMetadata(metadata)
    }
  )
  socket.onOther(
    BuilderSocketEvent.AppPublishChange,
    async ({ user, published }: { user: UIUser; published: boolean }) => {
      await workspacesStore.load()
      if (builderStore.websocket !== socket) {
        return
      }
      if (published) {
        await Promise.all([
          deploymentStore.load(),
          workspaceDeploymentStore.fetch(),
        ])
      }
      const verb = published ? "published" : "unpublished"
      notifications.success(`${helpers.getUserLabel(user)} ${verb} this app`)
    }
  )

  // Automation events
  socket.onOther(
    BuilderSocketEvent.AutomationChange,
    ({ id, automation }: { id: string; automation: Automation }) => {
      automationStore.actions.replace(id, automation)
    }
  )

  socket.on(
    BuilderSocketEvent.AutomationTestProgress,
    (event: AutomationTestProgressEvent) => {
      automationStore.actions.handleTestProgress(event)
    }
  )

  return socket
}
