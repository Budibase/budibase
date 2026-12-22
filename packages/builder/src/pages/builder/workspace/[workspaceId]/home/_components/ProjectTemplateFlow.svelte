<svelte:options runes={true} />

<script lang="ts">
  import { getErrorMessage } from "@/helpers/errors"
  import { featureFlags, projectsStore } from "@/stores/portal"
  import {
    InlineAlert,
    Modal,
    keepOpen,
    notifications,
    type ModalAPI,
  } from "@budibase/bbui"
  import {
    FeatureFlag,
    type ImportProjectTemplateResponse,
    type ProjectTemplateMetadata,
  } from "@budibase/types"
  import { onDestroy } from "svelte"
  import ProjectTemplateGalleryModal from "./ProjectTemplateGalleryModal.svelte"

  interface ImportCompletedPayload {
    response: ImportProjectTemplateResponse
    workspaceId: string
  }

  interface Props {
    currentWorkspaceId?: string
    currentWorkspaceName?: string
    onImported?: (_payload: ImportCompletedPayload) => unknown
    onGalleryClose?: () => void
  }

  let {
    currentWorkspaceId = "",
    currentWorkspaceName = "",
    onImported = () => {},
    onGalleryClose = () => {},
  }: Props = $props()

  let galleryModal = $state<ModalAPI>()
  let galleryTemplates = $state<ProjectTemplateMetadata[]>([])
  let isLoadingGallery = $state(false)
  let galleryError = $state("")
  let importingKey = $state("")
  let importError = $state("")
  let isDestroyed = false

  const templatesEnabled = $derived($featureFlags[FeatureFlag.TEMPLATES])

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

  const importTemplate = async ({
    key: templateKey,
  }: ProjectTemplateMetadata) => {
    if (!currentWorkspaceId || importingKey) {
      return
    }
    const workspaceId = currentWorkspaceId
    importError = ""
    importingKey = templateKey
    try {
      const response = await projectsStore.importTemplate({
        templateKey,
        workspaceId,
      })
      if (isDestroyed || workspaceId !== currentWorkspaceId) {
        return
      }
      galleryModal?.hide()
      onGalleryClose()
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
    if (!templatesEnabled || importingKey) {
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
      onSelect={importTemplate}
      onRetry={loadGalleryTemplates}
    />
  </Modal>
{/if}
