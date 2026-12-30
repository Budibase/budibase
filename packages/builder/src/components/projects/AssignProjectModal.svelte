<script lang="ts">
  import { tick, untrack } from "svelte"
  import { Body, ModalContent, keepOpen } from "@budibase/bbui"
  import type { UpdateProjectAssignmentRequest } from "@budibase/types"
  import ProjectSelect from "@/components/common/ProjectSelect.svelte"
  import { refreshBuilderData, workspaceStore } from "@/stores/builder"
  import { projectsStore } from "@/stores/portal"
  import { getErrorMessage } from "@/helpers/errors"

  interface AssignableProjectResource {
    id: string
    revision: string
    name: string
    typeLabel: string
    projectIds?: string[]
  }

  interface Props {
    resource: AssignableProjectResource
    onConfirm: (_selection: UpdateProjectAssignmentRequest) => unknown
  }

  let { resource, onConfirm }: Props = $props()
  let resourceRev = $state(untrack(() => resource.revision))
  let selectedProjectIds = $state(
    untrack(() => [...(resource.projectIds || [])])
  )
  let saveError = $state("")
  let conflict = $state(false)

  const reloadAssignment = async () => {
    conflict = true
    try {
      await Promise.all([
        refreshBuilderData(),
        projectsStore.fetch($workspaceStore.appId),
      ])
      await tick()
      if (!resource.revision || resource.revision === resourceRev) {
        saveError =
          "This resource may no longer be available. Reload the workspace to check."
        return
      }
      resourceRev = resource.revision
      selectedProjectIds = [...(resource.projectIds || [])]
      saveError =
        "This resource changed. Review the latest project assignments before saving again."
      conflict = false
    } catch {
      saveError = "Could not reload project assignments. Try again."
    }
  }

  const confirm = async () => {
    if (conflict) {
      await reloadAssignment()
      return keepOpen
    }
    saveError = ""
    try {
      return await onConfirm({
        resourceRev,
        projectIds: selectedProjectIds,
      })
    } catch (error) {
      if (
        typeof error === "object" &&
        error !== null &&
        "status" in error &&
        error.status === 409
      ) {
        await reloadAssignment()
      } else {
        saveError = getErrorMessage(error) || "Unable to update project"
      }
      return keepOpen
    }
  }
</script>

<ModalContent
  title="Assign to projects"
  confirmText={conflict ? "Reload assignments" : "Save changes"}
  size="M"
  onConfirm={confirm}
>
  <Body size="S" color="var(--spectrum-global-color-gray-700)">
    Choose which projects include
    <span class="resource-name">{resource.name}</span>
  </Body>

  <ProjectSelect bind:value={selectedProjectIds} />

  {#if saveError}
    <div role="alert">
      <Body size="S" color="var(--color-red-500)">{saveError}</Body>
    </div>
  {/if}
</ModalContent>
