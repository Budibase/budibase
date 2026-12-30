<script lang="ts">
  import {
    Body,
    Checkbox,
    InlineAlert,
    Input,
    ModalContent,
    Select,
    Toggle,
  } from "@budibase/bbui"
  import type {
    ExportProjectRequest,
    ProjectResponse,
    UsedResource,
  } from "@budibase/types"

  interface ConfirmPayload extends ExportProjectRequest {
    id: string
  }

  interface Props {
    projects?: ProjectResponse[]
    selectedProjectId?: string
    projectIdsWithResources?: string[]
    loadDependencies: (id: string) => Promise<UsedResource[]>
    onConfirm?: (payload: ConfirmPayload) => unknown
  }

  let {
    projects = [],
    selectedProjectId = "",
    projectIdsWithResources,
    loadDependencies,
    onConfirm = () => {},
  }: Props = $props()

  let projectId = $state("")
  let dependencies = $state<UsedResource[]>([])
  let dependencyIds = $state<string[]>([])
  let loading = $state(false)
  let failed = $state(false)

  $effect(() => {
    const id = projectId
    dependencies = []
    dependencyIds = []
    failed = false
    loading = false
    if (!id || projectIsEmpty) return

    let cancelled = false
    loading = true
    const load = async () => {
      try {
        const resources = await loadDependencies(id)
        if (!cancelled) {
          dependencies = resources
          dependencyIds = resources.map(resource => resource.id)
        }
      } catch {
        if (!cancelled) failed = true
      } finally {
        if (!cancelled) loading = false
      }
    }
    load()
    return () => {
      cancelled = true
    }
  })

  let includeRows = $state(false)
  let encrypted = $state(false)
  let encryptPassword = $state("")
  let projectIsEmpty = $derived(
    !!projectId &&
      !!projectIdsWithResources &&
      !projectIdsWithResources.includes(projectId)
  )
  let disabled = $derived(
    !projectId ||
      projectIsEmpty ||
      loading ||
      failed ||
      (encrypted && !encryptPassword.trim())
  )
  let initialised = $state(false)

  $effect(() => {
    if (initialised || !projects.length) {
      return
    }
    const selectedProject = projects.find(
      project => project._id === selectedProjectId
    )

    if (selectedProject) {
      projectId = selectedProject._id
    } else if (projects.length === 1) {
      projectId = projects[0]._id
    }

    initialised = true
  })

  $effect(() => {
    if (!encrypted && encryptPassword) {
      encryptPassword = ""
    }
  })
</script>

<ModalContent
  title="Export project"
  confirmText="Export"
  size="M"
  {disabled}
  onConfirm={() =>
    onConfirm({
      id: projectId,
      dependencyIds,
      includeRows,
      encryptPassword: encrypted ? encryptPassword.trim() : undefined,
    })}
>
  <Body size="S">
    Export a portable Project package for use in another workspace.
  </Body>

  <Select
    label="Project"
    bind:value={projectId}
    options={projects}
    getOptionLabel={project => project.name}
    getOptionValue={project => project._id}
    getOptionColour={project => project.color}
  />

  {#if loading}
    <Body size="S">Loading dependencies…</Body>
  {:else if failed}
    <InlineAlert
      header="Couldn't load dependencies. Reopen the export dialog to retry."
    />
  {:else if dependencies.length}
    <Body size="S"
      >Include referenced resources in this export. Excluding a resource can
      leave broken references after import.</Body
    >
    <div class="dependencies">
      {#each dependencies as resource (resource.id)}
        <Checkbox
          size="S"
          text={resource.name + " (" + resource.type.replaceAll("_", " ") + ")"}
          value={dependencyIds.includes(resource.id)}
          on:change={event =>
            (dependencyIds = event.detail
              ? [...dependencyIds, resource.id]
              : dependencyIds.filter(id => id !== resource.id))}
        />
      {/each}
    </div>
  {/if}

  <Toggle text="Include rows and attachments" bind:value={includeRows} />
  <Body size="S">
    Includes all rows from included Budibase DB tables, including shared tables,
    and their referenced attachments.
  </Body>

  <Toggle text="Encrypt export" bind:value={encrypted} />

  {#if encrypted}
    <Input
      type="password"
      label="Password"
      placeholder="Type here..."
      autocomplete="new-password"
      bind:value={encryptPassword}
    />
    {#if includeRows}
      <InlineAlert header="Attachments are not encrypted in the export." />
    {/if}
  {/if}
</ModalContent>

<style>
  .dependencies {
    display: grid;
    gap: 8px;
    max-height: 200px;
    overflow-y: auto;
  }
</style>
