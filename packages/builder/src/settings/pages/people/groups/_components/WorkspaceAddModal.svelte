<script lang="ts">
  import {
    Body,
    Layout,
    ModalContent,
    Multiselect,
    Select,
    keepOpen,
    notifications,
  } from "@budibase/bbui"
  import { untrack } from "svelte"
  import GlobalRoleSelect from "@/components/common/GlobalRoleSelect.svelte"
  import { createWorkspaceRoles } from "./workspaceRoles.svelte"
  import { workspacesStore } from "@/stores/portal/workspaces"
  import { groups } from "@/stores/portal/groups"
  import { Constants } from "@budibase/frontend-core"
  import { workspaceRoleOptions } from "../../users/workspaceAccess"
  import GroupIcon from "./GroupIcon.svelte"

  interface WorkspaceOption {
    label: string
    value: string
  }

  interface Props {
    groupId: string
  }

  let { groupId }: Props = $props()

  let selectedWorkspaceIds = $state<string[]>([])
  let selectedRole = $state(Constants.BudibaseRoles.AppUser)
  let selectedEndUserRole = $state(Constants.Roles.BASIC)
  let workspaceSearchTerm = $state("")

  const group = $derived($groups.find(x => x._id === groupId))
  const assignedWorkspaceIds = $derived(
    group ? groups.getGroupAppIds(group) : []
  )
  const workspaceOptions = $derived(
    Object.values(
      $workspacesStore.apps.reduce<Record<string, WorkspaceOption>>(
        (acc, workspace) => {
          const prodWorkspaceId = workspacesStore.getProdWorkspaceID(
            workspace.devId || ""
          )
          if (!prodWorkspaceId) {
            return acc
          }
          if (
            assignedWorkspaceIds.includes(prodWorkspaceId) ||
            acc[prodWorkspaceId]
          ) {
            return acc
          }
          acc[prodWorkspaceId] = {
            label: workspace.name,
            value: prodWorkspaceId,
          }
          return acc
        },
        {}
      )
    ).sort((a, b) => a.label.localeCompare(b.label))
  )
  const validOptionIds = $derived(workspaceOptions.map(option => option.value))
  const selectedWorkspaceIdsForSubmit = $derived(
    selectedWorkspaceIds.filter(id => validOptionIds.includes(id))
  )
  const workspaceRoles = createWorkspaceRoles()
  const singleWorkspace = $derived(
    selectedWorkspaceIdsForSubmit.length === 1
      ? selectedWorkspaceIdsForSubmit[0]
      : undefined
  )
  $effect(() => {
    const role = untrack(() => selectedEndUserRole)
    if (role !== Constants.Roles.BASIC && role !== Constants.Roles.ADMIN) {
      selectedEndUserRole = ""
    }
    return workspaceRoles.load(singleWorkspace)
  })

  const unavailableRole = $derived(
    selectedRole === Constants.BudibaseRoles.AppUser &&
      !workspaceRoles.options.some(
        option => option.value === selectedEndUserRole
      )
  )
  const confirmDisabled = $derived(
    !selectedWorkspaceIdsForSubmit.length ||
      (selectedRole === Constants.BudibaseRoles.AppUser &&
        (workspaceRoles.status !== "ready" || unavailableRole))
  )

  export function reset() {
    selectedWorkspaceIds = []
    selectedRole = Constants.BudibaseRoles.AppUser
    selectedEndUserRole = Constants.Roles.BASIC
    workspaceSearchTerm = ""
  }

  const getWorkspaceRole = () => {
    if (selectedRole === Constants.BudibaseRoles.Creator) {
      return Constants.Roles.CREATOR
    }
    return selectedEndUserRole
  }

  const onConfirm = async () => {
    if (confirmDisabled) {
      return keepOpen
    }
    try {
      await groups.addApps(
        groupId,
        selectedWorkspaceIdsForSubmit,
        getWorkspaceRole()
      )
      reset()
    } catch (error) {
      notifications.error("Error assigning workspaces")
      return keepOpen
    }
  }
</script>

<ModalContent
  {onConfirm}
  size="M"
  title="Assign workspaces"
  confirmText="Assign"
  disabled={confirmDisabled}
>
  <Layout noPadding gap="S">
    <div class="group-name">
      <GroupIcon {group} size="S" />
      <Body><b>{group?.name}</b></Body>
    </div>
    <Multiselect
      bind:value={selectedWorkspaceIds}
      bind:searchTerm={workspaceSearchTerm}
      label="Workspaces"
      options={workspaceOptions}
      getOptionLabel={(option: WorkspaceOption) => option.label}
      getOptionValue={(option: WorkspaceOption) => option.value}
      placeholder={workspaceOptions.length
        ? "Select workspaces"
        : "No available workspaces"}
      searchPlaceholder="Search workspace"
      autocomplete
    />
    <GlobalRoleSelect
      label="Workspace access"
      bind:value={selectedRole}
      options={workspaceRoleOptions}
    />
    {#if selectedRole === Constants.BudibaseRoles.AppUser}
      <Select
        label="App role"
        bind:value={selectedEndUserRole}
        options={workspaceRoles.options}
        disabled={workspaceRoles.status !== "ready"}
        getOptionLabel={option => option.label}
        getOptionValue={option => option.value}
        getOptionColour={option => option.color}
        placeholder={false}
      />
      {#if workspaceRoles.status === "loading"}
        <Body>Loading workspace roles…</Body>
      {:else if workspaceRoles.status === "failed"}
        <Body
          >Couldn't load workspace roles. Reselect the workspace to try again.</Body
        >
      {:else if unavailableRole}
        <Body
          >The selected role doesn't apply here. Choose an app role to continue.</Body
        >
      {:else if !singleWorkspace}
        <Body
          >Select one workspace to choose a custom role. Multiple workspaces
          share the same Basic or Admin role.</Body
        >
      {/if}
    {/if}
  </Layout>
</ModalContent>

<style>
  .group-name {
    display: flex;
    align-items: center;
    gap: var(--spacing-s);
  }
</style>
