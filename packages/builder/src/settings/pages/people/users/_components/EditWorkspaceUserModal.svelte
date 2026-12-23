<script lang="ts">
  import { onDestroy, untrack } from "svelte"
  import {
    Body,
    Input,
    Layout,
    ModalContent,
    Select,
    keepOpen,
    notifications,
  } from "@budibase/bbui"
  import { Constants } from "@budibase/frontend-core"
  import type { User } from "@budibase/types"
  import { roles } from "@/stores/builder"
  import { auth, users } from "@/stores/portal"
  import {
    getAppRoleOptions,
    workspaceRoleLabel,
    type WorkspaceAccess,
  } from "../workspaceAccess"

  interface WorkspaceUser extends Omit<User, "userGroups"> {
    workspaceAccess?: WorkspaceAccess
  }

  interface Props {
    user?: WorkspaceUser | null
    workspaceId: string
    readonly?: boolean
    isTenantOwner?: boolean
    onsaved?: () => void
  }

  let {
    user = null,
    workspaceId,
    readonly = false,
    isTenantOwner = false,
    onsaved,
  }: Props = $props()

  const openedWorkspaceId = untrack(() => workspaceId)
  const workspaceChanged = $derived(openedWorkspaceId !== workspaceId)
  let closed = false
  onDestroy(() => {
    closed = true
  })

  const grants = $derived(user?.workspaceAccess?.groups || [])
  const groupEdit = $derived(
    grants.find(group => group.role === Constants.Roles.CREATOR)
  )
  const globalAccess = $derived(
    isTenantOwner || user?.admin?.global || user?.builder?.global
  )
  const disableFields = $derived(
    readonly || workspaceChanged || !!user?.scimInfo?.isSync
  )
  const disableRole = $derived(
    readonly || globalAccess || user?._id === $auth.user?._id
  )
  const initialRole = $derived.by(() => {
    if (user?.builder?.apps?.includes(workspaceId)) {
      return Constants.Roles.CREATOR
    }
    return (
      user?.roles?.[workspaceId] || (grants.length ? Constants.Roles.GROUP : "")
    )
  })
  let directRole = $derived(initialRole)
  let firstName = $derived(user?.firstName || "")
  let lastName = $derived(user?.lastName || "")
  let saving = $state(false)
  const label = (roleId: string) =>
    workspaceRoleLabel({ roleId, roles: $roles })
  const options = $derived([
    ...(grants.length
      ? [{ label: "Use group access", value: Constants.Roles.GROUP }]
      : []),
    ...getAppRoleOptions($roles).map(option => ({
      label: `App role · ${option.label}`,
      value: option.value,
    })),
    { label: "Can edit · Creator", value: Constants.Roles.CREATOR },
  ])
  const knownRole = $derived(
    options.some(option => option.value === directRole)
  )
  const nameChanged = $derived(
    !disableFields &&
      (firstName !== (user?.firstName || "") ||
        lastName !== (user?.lastName || ""))
  )
  const roleChanged = $derived(!disableRole && directRole !== initialRole)
  const canSave = $derived(
    !saving &&
      !!workspaceId &&
      !workspaceChanged &&
      (roleChanged ? knownRole : nameChanged)
  )

  const onConfirm = async () => {
    if (!user?._id || !canSave) return keepOpen
    const userId = user._id
    const revision = user._rev
    const requestedRole = roleChanged ? directRole : undefined
    const contextChanged = () =>
      closed ||
      workspaceChanged ||
      user?._id !== userId ||
      (requestedRole !== undefined &&
        (!roleChanged || !knownRole || requestedRole !== directRole))
    saving = true
    let nameSaved = false
    try {
      const current = await users.get(userId)
      if (!current) return keepOpen
      if (
        contextChanged() ||
        current._id !== userId ||
        !current._rev ||
        current._rev !== revision
      ) {
        notifications.error("Refresh the user list before saving changes.")
        return keepOpen
      }
      let rev = current._rev
      if (nameChanged) {
        const saved = await users.save({
          ...current,
          firstName: firstName.trim() || undefined,
          lastName: lastName.trim() || undefined,
        })
        nameSaved = true
        rev = saved._rev
      }
      if (requestedRole) {
        if (!rev || contextChanged()) {
          throw new Error("The workspace or assignment changed during save")
        }
        if (requestedRole === Constants.Roles.GROUP) {
          await users.removeUserFromWorkspace(userId, rev, openedWorkspaceId)
        } else {
          await users.addUserToWorkspace(
            userId,
            requestedRole,
            rev,
            openedWorkspaceId
          )
        }
      }
      notifications.success("User updated successfully")
      onsaved?.()
    } catch {
      if (nameSaved) {
        notifications.error(
          "Name saved. Check workspace access before trying again."
        )
        onsaved?.()
        return
      }
      notifications.error("Error updating user")
      return keepOpen
    } finally {
      saving = false
    }
  }
</script>

<ModalContent
  size="M"
  title="Edit workspace user"
  confirmText="Save user"
  cancelText="Cancel"
  showCloseIcon={false}
  disableCancelOnConfirm
  {onConfirm}
  disabled={!canSave}
>
  <Layout noPadding gap="S">
    <Input label="Email" value={user?.email} readonly />
    <div class="names">
      <Input
        label="First name"
        bind:value={firstName}
        disabled={disableFields || saving}
      />
      <Input
        label="Last name"
        bind:value={lastName}
        disabled={disableFields || saving}
      />
    </div>
    {#if user?.scimInfo?.isSync}
      <Body size="S"
        >Your identity provider manages this user’s name and email.</Body
      >
    {/if}
    {#if workspaceChanged}
      <Body
        >Workspace changed. Reopen this user from the workspace you want to
        edit.</Body
      >
    {:else if globalAccess}
      <Body
        >This organisation role grants editing access to all workspaces. Manage
        it in organisation settings.</Body
      >
    {:else}
      <Select
        label="Direct access"
        bind:value={directRole}
        {options}
        getOptionLabel={option => option.label}
        getOptionValue={option => option.value}
        placeholder={false}
        disabled={disableRole || saving}
      />
    {/if}
    {#if !workspaceChanged && grants.length}
      <div class="grants">
        <Body><b>Group access</b></Body>
        {#each grants as group}
          <div class="grant">
            <span>{group.name}</span><span>{label(group.role)}</span>
          </div>
        {/each}
      </div>
    {/if}
    {#if user?.workspaceAccess?.groupsMissing}
      <Body size="S"
        >Some group details are unavailable. Other permissions may still apply.</Body
      >
    {/if}
    {#if !workspaceChanged && !globalAccess}
      <div class="explanation" role="status">
        {#if !knownRole}
          The current assignment is unavailable. Choose a replacement to change
          access.
        {:else if directRole === Constants.Roles.CREATOR}
          Creators can edit this workspace and create new workspaces.
        {:else}
          {#if directRole === Constants.Roles.GROUP && roleChanged}
            <strong>This removes the direct role.</strong> Group access remains and
            may give this user more permissions.
          {/if}
          {#if groupEdit}
            This user can still edit the workspace through {groupEdit.name}.
          {:else if directRole === Constants.Roles.GROUP}
            {#if grants.length === 1}
              {grants[0].name} assigns the {label(grants[0].role)} app role.
            {:else}
              Budibase uses the highest-ranked group role. Permissions are not
              combined.
            {/if}
          {:else if grants.length}
            The direct app role takes precedence over group app roles.
          {:else}
            This role grants access to published apps without workspace editing
            rights.
          {/if}
          {#if directRole === Constants.Roles.ADMIN}
            App admins do not gain organisation admin rights.
          {/if}
          {#if user?.builder?.creator}
            This user can still create new workspaces.
          {/if}
        {/if}
      </div>
    {/if}
  </Layout>
</ModalContent>

<style>
  .names {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--spacing-m);
  }
  .explanation {
    line-height: 1.5;
    margin-top: var(--spacing-s);
    overflow-wrap: anywhere;
  }
  .grants {
    display: grid;
    gap: var(--spacing-s);
    margin-top: var(--spacing-m);
  }
  .grant {
    display: flex;
    justify-content: space-between;
    gap: var(--spacing-m);
    overflow-wrap: anywhere;
  }
</style>
