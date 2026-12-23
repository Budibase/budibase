<script lang="ts">
  import {
    Body,
    Layout,
    ModalContent,
    Select,
    keepOpen,
    notifications,
  } from "@budibase/bbui"
  import GlobalRoleSelect from "@/components/common/GlobalRoleSelect.svelte"
  import { createWorkspaceRoles } from "./workspaceRoles.svelte"
  import { groups } from "@/stores/portal/groups"
  import { Constants } from "@budibase/frontend-core"
  import { workspaceRoleOptions } from "../../users/workspaceAccess"
  import type { StoreWorkspace } from "@/types"

  interface Workspace extends StoreWorkspace {
    prodAppId: string
    role?: string
  }

  interface Props {
    groupId: string
    workspace?: Workspace
    openToken?: number
  }

  let { groupId, workspace, openToken = 0 }: Props = $props()

  let selectedRole = $state(Constants.BudibaseRoles.AppUser)
  let selectedEndUserRole = $state(Constants.Roles.BASIC)
  const workspaceRoles = createWorkspaceRoles()
  const workspaceId = $derived(workspace?.prodAppId)
  const unavailableRole = $derived(
    selectedRole === Constants.BudibaseRoles.AppUser &&
      !workspaceRoles.options.some(
        option => option.value === selectedEndUserRole
      )
  )
  const confirmDisabled = $derived(
    !workspaceId || workspaceRoles.status !== "ready" || unavailableRole
  )

  function setInitialRoleValues() {
    if (workspace?.role === Constants.Roles.CREATOR) {
      selectedRole = Constants.BudibaseRoles.Creator
      selectedEndUserRole = Constants.Roles.BASIC
      return
    }
    selectedRole = Constants.BudibaseRoles.AppUser
    selectedEndUserRole = workspace?.role || ""
  }

  $effect(() => {
    if (!workspaceId || !openToken) return
    setInitialRoleValues()
    return workspaceRoles.load(workspaceId)
  })

  const getWorkspaceRole = () => {
    if (selectedRole === Constants.BudibaseRoles.Creator) {
      return Constants.Roles.CREATOR
    }
    return selectedEndUserRole
  }

  const onConfirm = async () => {
    if (confirmDisabled || !workspaceId) {
      return keepOpen
    }
    try {
      await groups.addApp(groupId, workspaceId, getWorkspaceRole())
    } catch (error) {
      notifications.error("Error updating workspace role")
      return keepOpen
    }
  }
</script>

<ModalContent
  {onConfirm}
  size="M"
  title="Edit workspace role"
  confirmText="Save"
  disabled={confirmDisabled}
>
  <Layout noPadding gap="S">
    <Body><b>{workspace?.name}</b></Body>
    <GlobalRoleSelect
      label="Workspace access"
      disabled={workspaceRoles.status !== "ready"}
      bind:value={selectedRole}
      options={workspaceRoleOptions}
    />
    {#if selectedRole === Constants.BudibaseRoles.AppUser}
      <Select
        label="App role"
        disabled={workspaceRoles.status !== "ready"}
        bind:value={selectedEndUserRole}
        options={workspaceRoles.options}
        getOptionLabel={option => option.label}
        getOptionValue={option => option.value}
        getOptionColour={option => option.color}
        placeholder={false}
      />
    {/if}
    {#if workspaceRoles.status === "loading"}
      <Body>Loading workspace roles…</Body>
    {:else if workspaceRoles.status === "failed"}
      <Body
        >Couldn't load workspace roles. Reopen this dialog to try again.</Body
      >
    {:else if unavailableRole}
      <Body
        >The assigned app role is unavailable. Choose a replacement to save.</Body
      >
    {/if}
  </Layout>
</ModalContent>
