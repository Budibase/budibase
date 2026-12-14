<svelte:options runes={true} />

<script lang="ts">
  import { API } from "@/api"
  import { getErrorMessage } from "@/helpers/errors"
  import {
    auth,
    featureFlags,
    projectsStore,
    workspacesStore,
  } from "@/stores/portal"
  import {
    InlineAlert,
    Modal,
    keepOpen,
    notifications,
    type ModalAPI,
  } from "@budibase/bbui"
  import { sdk } from "@budibase/shared-core"
  import {
    FeatureFlag,
    type ImportProjectTemplateResponse,
    type ProjectTemplateIntent,
    type ProjectTemplateMetadata,
  } from "@budibase/types"
  import { onDestroy, onMount, tick } from "svelte"
  import ImportProjectTemplateModal, {
    type ProjectTemplateWorkspaceOption,
    type TemplateImportRequest,
  } from "./ImportProjectTemplateModal.svelte"
  import ProjectTemplateGalleryModal from "./ProjectTemplateGalleryModal.svelte"

  interface ImportCompletedPayload {
    response: ImportProjectTemplateResponse
    workspaceId: string
  }

  interface Props {
    workspaces?: ProjectTemplateWorkspaceOption[]
    currentWorkspaceId?: string
    currentWorkspaceName?: string
    canCreateWorkspace?: boolean
    onImported?: (_payload: ImportCompletedPayload) => unknown
    onGalleryClose?: () => void
  }

  let {
    workspaces = [],
    currentWorkspaceId = "",
    currentWorkspaceName = "",
    canCreateWorkspace = false,
    onImported = () => {},
    onGalleryClose = () => {},
  }: Props = $props()

  let modal = $state<ModalAPI>()
  let galleryModal = $state<ModalAPI>()
  let template = $state<ProjectTemplateMetadata>()
  let galleryTemplates = $state<ProjectTemplateMetadata[]>([])
  let handledTemplateKey = $state("")
  let isResolvingIntent = $state(false)
  let importingKey = $state("")
  let importError = $state("")
  let isLoadingGallery = $state(false)
  let galleryError = $state("")
  let isDestroyed = false
  let createdWorkspace = $state<
    ProjectTemplateWorkspaceOption & { appId: string }
  >()

  const templatesEnabled = $derived($featureFlags[FeatureFlag.TEMPLATES])

  const clearIntent = async (intent: ProjectTemplateIntent) => {
    await auth.clearProjectTemplateIntent(intent)
    handledTemplateKey = ""
    template = undefined
    createdWorkspace = undefined
  }

  const dismissIntent = async () => {
    try {
      await clearIntent({ templateKey: handledTemplateKey })
      return true
    } catch (error) {
      console.error("Unable to dismiss Project template intent", error)
      notifications.error(
        "Unable to dismiss this Project template. Try again before leaving the workspace."
      )
      return false
    }
  }

  const handleIntent = async () => {
    const intent = $auth.initInfo?.projectTemplate
    if (!intent || handledTemplateKey === intent.templateKey) {
      return
    }

    handledTemplateKey = intent.templateKey
    isResolvingIntent = true
    try {
      if (!templatesEnabled) {
        await clearIntent(intent)
        return
      }

      const templates = await projectsStore.fetchTemplates()
      const resolvedTemplate = templates.find(
        candidate => candidate.key === intent.templateKey
      )
      if (!resolvedTemplate) {
        await clearIntent(intent)
        notifications.error("This Project template is no longer available.")
        return
      }

      createdWorkspace = undefined
      importError = ""
      template = resolvedTemplate
      await tick()
      modal?.show()
    } catch (error) {
      handledTemplateKey = ""
      console.error(error)
      notifications.error(
        getErrorMessage(error) || "Unable to load the Project template"
      )
    } finally {
      isResolvingIntent = false
    }
  }

  const resolveDestination = async (request: TemplateImportRequest) => {
    if (!createdWorkspace) {
      if ("workspaceId" in request) {
        return request.workspaceId
      }
      if (!canCreateWorkspace) {
        throw new Error(
          "Your plan or role does not allow creating another workspace."
        )
      }
      const data = new FormData()
      data.append("name", request.workspaceName)
      const { appId, instance } = await API.createApp(data)
      // Keep the destination if refreshing permissions or importing fails.
      createdWorkspace = {
        id: instance._id,
        name: request.workspaceName,
        appId,
      }
    }
    if (!sdk.users.isBuilder($auth.user, createdWorkspace.appId)) {
      await auth.getSelf()
    }
    await workspacesStore.load()
    return createdWorkspace.id
  }

  const completeImport = async ({
    response,
    workspaceId,
  }: ImportCompletedPayload) => {
    try {
      await onImported({ response, workspaceId })
    } catch (error) {
      console.error("Unable to refresh after Project template import", error)
      notifications.warning(
        "Project imported, but the workspace could not be refreshed. Reload to see all imported resources."
      )
    }
  }

  const clearImportedIntent = async ({
    templateKey,
  }: ProjectTemplateIntent) => {
    try {
      await auth.clearProjectTemplateIntent({ templateKey })
    } catch (error) {
      console.error("Unable to clear imported Project template intent", error)
      if ($auth.initInfo?.projectTemplate?.templateKey === templateKey) {
        auth.clearInitInfoState()
      }
      notifications.warning(
        "Project imported. The template link could not be cleared, so dismiss the prompt if it reappears."
      )
    }
  }

  const importTemplate = async ({
    source,
    request,
  }: {
    source: "gallery" | "link"
    request: TemplateImportRequest
  }) => {
    if (!currentWorkspaceId || importingKey) {
      return keepOpen
    }
    const origin = currentWorkspaceId
    const { templateKey } = request
    importError = ""
    importingKey = templateKey
    try {
      const workspaceId = await resolveDestination(request)
      const response = await projectsStore.importTemplate({
        templateKey,
        workspaceId,
      })
      if (source === "link") {
        await clearImportedIntent({ templateKey })
      }
      if (isDestroyed || origin !== currentWorkspaceId) {
        return
      }
      if (source === "gallery") {
        galleryModal?.hide()
        onGalleryClose()
      } else {
        modal?.hide()
        template = undefined
        createdWorkspace = undefined
      }
      return completeImport({ response, workspaceId })
    } catch (error) {
      console.error(error)
      importError =
        getErrorMessage(error) || "Unable to import Project template"
      return keepOpen
    } finally {
      importingKey = ""
    }
  }

  const loadGalleryTemplates = async () => {
    if (isLoadingGallery) {
      return
    }

    isLoadingGallery = true
    galleryError = ""
    try {
      galleryTemplates = await projectsStore.fetchTemplates()
    } catch (error) {
      console.error(error)
      galleryError =
        getErrorMessage(error) || "Unable to load Project templates"
    } finally {
      isLoadingGallery = false
    }
  }

  export const showGallery = async () => {
    if (!templatesEnabled || template || isResolvingIntent || importingKey) {
      return
    }

    if ($auth.initInfo?.projectTemplate) {
      await handleIntent()
      return
    }

    importError = ""
    galleryTemplates = []
    galleryModal?.show()
    await loadGalleryTemplates()
  }

  onDestroy(() => {
    isDestroyed = true
  })

  onMount(async () => {
    await handleIntent()
  })
</script>

{#snippet importFailure()}
  {#if importError}
    <div role="alert">
      <InlineAlert
        type="negative"
        header="Import failed"
        message={importError}
      />
    </div>
  {/if}
{/snippet}

{#if template && templatesEnabled}
  <Modal
    bind:this={modal}
    beforeClose={dismissIntent}
    disableCancel={!!importingKey}
  >
    <ImportProjectTemplateModal
      {template}
      {workspaces}
      {currentWorkspaceId}
      {canCreateWorkspace}
      {createdWorkspace}
      {importFailure}
      onConfirm={request => importTemplate({ source: "link", request })}
    />
  </Modal>
{/if}

{#if templatesEnabled}
  <Modal
    bind:this={galleryModal}
    disableCancel={!!importingKey}
    on:cancel={onGalleryClose}
  >
    <ProjectTemplateGalleryModal
      templates={galleryTemplates}
      workspaceName={currentWorkspaceName}
      isLoading={isLoadingGallery}
      error={galleryError}
      {importFailure}
      selectedTemplateKey={importingKey}
      onSelect={({ key }) =>
        importTemplate({
          source: "gallery",
          request: { templateKey: key, workspaceId: currentWorkspaceId },
        })}
      onRetry={loadGalleryTemplates}
    />
  </Modal>
{/if}
