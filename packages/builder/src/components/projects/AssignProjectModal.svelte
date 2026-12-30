<script lang="ts">
  import { untrack } from "svelte"
  import { Body, ModalContent, keepOpen } from "@budibase/bbui"
  import type { UpdateProjectAssignmentRequest } from "@budibase/types"
  import ProjectSelect from "@/components/common/ProjectSelect.svelte"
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
  const resourceRev = untrack(() => resource.revision)
  let selectedProjectIds = $state(
    untrack(() => [...(resource.projectIds || [])])
  )
  let saveError = $state("")

  const confirm = async () => {
    saveError = ""
    try {
      return await onConfirm({
        resourceRev,
        projectIds: selectedProjectIds,
      })
    } catch (error) {
      saveError = getErrorMessage(error) || "Unable to update project"
      return keepOpen
    }
  }
</script>

<ModalContent
  title="Assign to projects"
  confirmText="Save changes"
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
