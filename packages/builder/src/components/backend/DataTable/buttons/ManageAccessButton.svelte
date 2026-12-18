<script>
  import {
    ActionButton,
    Input,
    Select,
    Label,
    List,
    ListItem,
    Link,
    notifications,
  } from "@budibase/bbui"
  import { permissions as permissionsStore, roles } from "@/stores/builder"
  import DetailPopover from "@/components/common/DetailPopover.svelte"
  import ConfirmDialog from "@/components/common/ConfirmDialog.svelte"
  import { PermissionSource } from "@budibase/types"
  import { capitalise } from "@/helpers"
  import InfoDisplay from "@/pages/builder/workspace/[workspaceId]/design/[workspaceAppId]/[screenId]/[componentId]/_components/Component/InfoDisplay.svelte"
  import { Roles } from "@/constants/backend"
  import { createEventDispatcher } from "svelte"

  export let resourceId
  export let warnAboutPublicUse = false
  export let publicResourceType = "table"

  const dispatch = createEventDispatcher()

  const inheritedRoleId = "inherited"
  const builtins = [Roles.ADMIN, Roles.POWER, Roles.BASIC, Roles.PUBLIC]

  let permissions
  let excludedRoles = []
  let showPopover = true
  let dependantsInfoMessage
  let accessPopover
  let publicConfirmationDialog

  $: fetchPermissions(resourceId)
  $: loadDependantInfo(resourceId)
  $: roleMismatch = checkRoleMismatch(permissions)
  $: selectedRoleID = roleMismatch ? null : permissions?.[0]?.value
  $: selectedRole = $roles.find(x => x._id === selectedRoleID)
  $: selectedRoleColor = selectedRole?.uiMetadata?.color
  $: selectedRoleHighlight = selectedRoleColor
    ? window
        .getComputedStyle(document.body)
        .getPropertyValue(
          selectedRoleColor.substring(4, selectedRoleColor.length - 1)
        )
    : "#ff0000"

  $: readableRole = selectedRoleID ? selectedRole?.uiMetadata.displayName : null
  $: buttonLabel = readableRole ? `Access: ${readableRole}` : "Access"

  $: builtInRoles = builtins
    .map(roleId => $roles.find(x => x._id === roleId))
    .filter(r => !!r)
    .filter(r => !excludedRoles.includes(r._id))
  $: customRoles = $roles
    .filter(x => !builtins.includes(x._id))
    .slice()
    .toSorted((a, b) => {
      const aName = a.uiMetadata.displayName || a.name
      const bName = b.uiMetadata.displayName || b.name
      return aName < bName ? -1 : 1
    })

  const fetchPermissions = async id => {
    permissions = undefined
    const res = await permissionsStore.forResourceDetailed(id)
    if (id !== resourceId) {
      return
    }
    excludedRoles = res?.excludedRoles || []
    permissions = Object.entries(res?.permissions || {}).map(([perm, info]) => {
      let enriched = {
        permission: perm,
        value:
          info.permissionType === PermissionSource.INHERITED
            ? inheritedRoleId
            : info.role,
        options: [...$roles],
      }
      if (info.inheritablePermission) {
        enriched.options.unshift({
          _id: inheritedRoleId,
          name: `Inherit (${
            $roles.find(x => x._id === info.inheritablePermission).name
          })`,
        })
      }
      return enriched
    })
  }

  const checkRoleMismatch = permissions => {
    if (!permissions || permissions.length < 2) {
      return false
    }
    return (
      permissions[0].value !== permissions[1].value ||
      permissions[0].value === inheritedRoleId
    )
  }

  const loadDependantInfo = async resourceId => {
    const dependantsInfo = await permissionsStore.getDependantsInfo(resourceId)
    const resourceByType = dependantsInfo?.resourceByType
    if (resourceByType) {
      const total = Object.values(resourceByType).reduce((p, c) => p + c, 0)
      let resourceDisplay =
        Object.keys(resourceByType).length === 1 && resourceByType.view
          ? "view"
          : "resource"

      if (total === 1) {
        dependantsInfoMessage = `1 ${resourceDisplay} is inheriting this access`
      } else if (total > 1) {
        dependantsInfoMessage = `${total} ${resourceDisplay}s are inheriting this access`
      } else {
        dependantsInfoMessage = null
      }
    } else {
      dependantsInfoMessage = null
    }
  }

  const changePermission = async role => {
    if (role === selectedRoleID) {
      return
    }
    try {
      await permissionsStore.save({
        level: "read",
        role,
        resource: resourceId,
      })
      await permissionsStore.save({
        level: "write",
        role,
        resource: resourceId,
      })
      await fetchPermissions(resourceId)
      notifications.success("Updated permissions")
    } catch (error) {
      console.error(error)
      notifications.error("Error updating permissions")
      try {
        await fetchPermissions(resourceId)
      } catch (fetchError) {
        console.error(fetchError)
      }
    } finally {
      dispatch("permissionsChanged")
    }
  }

  const selectRole = role => {
    if (role === selectedRoleID) {
      return
    }
    if (warnAboutPublicUse && role === Roles.PUBLIC) {
      accessPopover?.hide()
      publicConfirmationDialog?.show()
      return
    }
    changePermission(role)
  }
</script>

<div class="access-control">
  <DetailPopover
    title="Select access role"
    {showPopover}
    bind:this={accessPopover}
  >
    <svelte:fragment slot="anchor" let:open>
      <ActionButton
        icon="lock"
        selected={open || selectedRoleHighlight}
        quiet
        accentColor={selectedRoleHighlight}
      >
        {buttonLabel}
      </ActionButton>
    </svelte:fragment>

    {#if roleMismatch}
      <div class="row">
        <Label extraSmall grey>Level</Label>
        <Label extraSmall grey>Role</Label>
        {#each permissions as permission}
          <Input value={capitalise(permission.permission)} disabled />
          <Select
            placeholder={false}
            value={permission.value}
            on:change={e => changePermission(e.detail)}
            disabled
            options={permission.options}
            getOptionLabel={x => x.name}
            getOptionValue={x => x._id}
          />
        {/each}
      </div>
      <InfoDisplay
        error
        icon="warning"
        body="Your previous configuration is shown above.<br/> Please choose a single role for read and write access."
        allowHtml
      />
    {/if}

    <List>
      {#each builtInRoles as role}
        <ListItem
          title={role.uiMetadata.displayName}
          subtitle={role.uiMetadata.description}
          hoverable
          selected={selectedRoleID === role._id}
          icon="StatusLight"
          iconColor={role.uiMetadata.color}
          on:click={() => selectRole(role._id)}
        />
      {/each}
      {#each customRoles as role}
        <ListItem
          title={role.uiMetadata.displayName}
          subtitle={role.uiMetadata.description}
          hoverable
          selected={selectedRoleID === role._id}
          icon="StatusLight"
          iconColor={role.uiMetadata.color}
          on:click={() => selectRole(role._id)}
        />
      {/each}
    </List>

    {#if dependantsInfoMessage}
      <InfoDisplay info body={dependantsInfoMessage} />
    {/if}
  </DetailPopover>
</div>

<ConfirmDialog
  bind:this={publicConfirmationDialog}
  title="Are you sure?"
  body={publicResourceType === "view"
    ? "Making this view public gives everyone access to read and write its rows, regardless of how it is used in an app."
    : "Making this table public gives everyone access to read and write to its rows, regardless of how it is used in an app."}
  cancelText="Keep restricted"
  okText="Yes, make public"
  onOk={() => changePermission(Roles.PUBLIC)}
>
  <br /><br />
  <span class="public-guidance">
    Learn how to avoid public {publicResourceType} access in our
    <Link
      href="https://docs.budibase.com/docs/using-public-permissions"
      target="_blank"
      rel="noopener noreferrer">using public permissions guide</Link
    >
  </span>
</ConfirmDialog>

<style>
  .public-guidance :global(.spectrum-Link) {
    font-size: inherit;
    line-height: inherit;
  }
  .access-control {
    display: inline-flex;
    align-items: center;
    gap: var(--spacing-s);
  }
  .row {
    display: grid;
    grid-template-columns: 1fr 1fr;
    grid-gap: var(--spacing-s);
  }
</style>
