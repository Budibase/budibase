import { type Writable, get, type Readable, derived } from "svelte/store"
import { API } from "@/api"
import { notifications } from "@budibase/bbui"
import {
  DeploymentProgressResponse,
  DeploymentStatus,
  KnowledgeFileUploadProgress,
} from "@budibase/types"
import analytics, { Events, EventSource } from "@/analytics"
import { workspacesStore } from "@/stores/portal/workspaces"
import { DerivedBudiStore } from "@/stores/BudiStore"
import { workspaceStore } from "./workspace"
import { processStringSync } from "@budibase/string-templates"
import { getErrorMessage } from "@/helpers/errors"
import { selectedAppUrls } from "./appUrls"
import { workspaceDeploymentStore } from "@/stores/builder/workspaceDeployment"
import { automationStore } from "./automations"
import { workspaceAppStore } from "./workspaceApps"
import { agentsStore } from "@/stores/portal/agents"

interface DeploymentState {
  deployments: DeploymentProgressResponse[]
  isPublishing: boolean
  fileUploadProgress?: KnowledgeFileUploadProgress
  publishCount: number
}

interface DerivedDeploymentState extends DeploymentState {
  isPublished: boolean
  lastPublished?: string
  publishCount: number
}

class DeploymentStore extends DerivedBudiStore<
  DeploymentState,
  DerivedDeploymentState
> {
  constructor() {
    const makeDerivedStore = (
      store: Writable<DeploymentState>
    ): Readable<DerivedDeploymentState> => {
      return derived(
        [store, workspaceStore, workspacesStore],
        ([$store, $workspaceStore, $workspacesStore]) => {
          // Determine whether the app is published
          const app = $workspacesStore.apps.find(
            app => app.devId === $workspaceStore.appId
          )
          const deployments = $store.deployments.filter(
            x => x.status === DeploymentStatus.SUCCESS
          )
          const isPublished = app?.status === "published"

          // Generate last published string
          let lastPublished = undefined
          if (isPublished && deployments.length > 0) {
            lastPublished = processStringSync(
              `Your apps and automations were last published {{ duration time 'millisecond' }} ago`,
              {
                time:
                  new Date().getTime() -
                  new Date(deployments[0].updatedAt).getTime(),
              }
            )
          }
          return {
            ...$store,
            isPublished,
            lastPublished,
          }
        }
      )
    }
    super(
      {
        deployments: [],
        isPublishing: false,
        fileUploadProgress: undefined,
        publishCount: 0,
      },
      makeDerivedStore
    )
    this.load = this.load.bind(this)
    this.publishApp = this.publishApp.bind(this)
    this.completePublish = this.completePublish.bind(this)
    this.unpublishApp = this.unpublishApp.bind(this)
  }

  async load() {
    try {
      const deployments = await API.getAppDeployments()
      this.update(state => ({
        ...state,
        deployments,
      }))
    } catch (err) {
      notifications.error("Error fetching deployments")
    }
  }

  async publishApp(opts?: { seedProductionTables: boolean }): Promise<boolean> {
    if (get(this.store.store).isPublishing) {
      notifications.warning("A publish is already in progress")
      return false
    }
    let progressPoll: ReturnType<typeof setInterval> | undefined
    let polling = false
    let progressPollActive = true
    try {
      this.update(state => ({
        ...state,
        isPublishing: true,
        fileUploadProgress: undefined,
      }))
      progressPoll = setInterval(async () => {
        if (!progressPollActive || polling) {
          return
        }
        polling = true
        try {
          const deployments = await API.getAppDeployments()
          const pending = deployments.find(
            deployment => deployment.status === DeploymentStatus.PENDING
          )
          if (!progressPollActive) {
            return
          }
          const progress = pending?.fileUploadProgress
          const currentProgress = get(this.store.store).fileUploadProgress
          if (
            progress?.completed === currentProgress?.completed &&
            progress?.total === currentProgress?.total
          ) {
            return
          }
          this.update(state => ({
            ...state,
            fileUploadProgress: progress,
          }))
        } catch (_error) {
          // The publish request remains the source of success or failure.
        } finally {
          polling = false
        }
      }, 1000)
      await API.publishAppChanges(get(workspaceStore).appId, opts)
      progressPollActive = false
      clearInterval(progressPoll)
      progressPoll = undefined
      await this.completePublish()
      this.update(state => ({
        ...state,
        publishCount: state.publishCount + 1,
      }))
      return true
    } catch (error: any) {
      if (error?.status === 429) {
        notifications.warning(
          getErrorMessage(error) || "A publish is already in progress"
        )
      } else {
        analytics.captureException(error)
        const message = error?.message ? ` - ${error.message}` : ""
        notifications.error(`Error publishing app${message}`)
      }
      return false
    } finally {
      progressPollActive = false
      if (progressPoll) {
        clearInterval(progressPoll)
      }
      this.update(state => ({
        ...state,
        isPublishing: false,
        fileUploadProgress: undefined,
      }))
    }
  }

  async completePublish() {
    try {
      await Promise.all([
        workspaceDeploymentStore.fetch(),
        workspaceAppStore.refresh(),
        workspacesStore.load(),
        automationStore.actions.fetch(),
        agentsStore.fetchAgents(),
      ])
      await this.load()
    } catch (err) {
      notifications.error("Error refreshing app")
    }
  }

  async unpublishApp() {
    if (!get(this.derivedStore).isPublished) {
      return
    }
    try {
      await API.unpublishApp(get(workspaceStore).appId)
      await Promise.all([
        workspaceDeploymentStore.fetch(),
        workspaceAppStore.refresh(),
        workspacesStore.load(),
        automationStore.actions.fetch(),
      ])
      notifications.send("App unpublished", {
        type: "success",
        icon: "globe",
      })
    } catch (err) {
      notifications.error("Error unpublishing app")
    }
  }

  viewPublishedApp() {
    const app = get(workspaceStore)
    const { liveUrl } = get(selectedAppUrls)
    analytics.captureEvent(Events.APP_VIEW_PUBLISHED, {
      appId: app.appId,
      eventSource: EventSource.PORTAL,
    })

    window.open(liveUrl)
  }
}

export const deploymentStore = new DeploymentStore()
