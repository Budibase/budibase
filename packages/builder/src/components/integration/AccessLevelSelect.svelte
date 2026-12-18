<script lang="ts">
  import { Label, Link, notifications } from "@budibase/bbui"
  import { datasources, permissions } from "@/stores/builder"
  import { Constants } from "@budibase/frontend-core"
  import RoleSelect from "@/components/design/settings/controls/RoleSelect.svelte"
  import ConfirmDialog from "@/components/common/ConfirmDialog.svelte"
  import { PermissionLevel, SourceName, type Query } from "@budibase/types"

  export let query: Query
  export let label

  $: getPermissions(query)
  $: isMongo =
    $datasources.list.find(datasource => datasource._id === query?.datasourceId)
      ?.source === SourceName.MONGODB

  let roleId: string, loaded: boolean, fetched: Query | undefined
  let displayRoleId = ""
  export let isPublicQuery = false
  let publicConfirmationDialog: ConfirmDialog
  // Existing MongoDB queries may still be public, though Public is no longer an option.
  // Clear the selection so the "Public (existing)" placeholder can describe that state.
  $: displayRoleId = isMongo && roleId === Constants.Roles.PUBLIC ? "" : roleId

  function resetDisplayRole() {
    displayRoleId = isMongo && roleId === Constants.Roles.PUBLIC ? "" : roleId
  }

  function selectRole(role: string | undefined) {
    if (role === roleId) {
      return
    }
    if (role === Constants.Roles.PUBLIC) {
      publicConfirmationDialog.show()
      return
    }
    updateRole(role)
  }

  async function readPermissions(queryId: string) {
    const resourcePermissions = await permissions.forResource(queryId)
    if (query?._id === queryId) {
      roleId = resourcePermissions.read.role
      isPublicQuery = Object.values(resourcePermissions).some(
        permission => permission.role === Constants.Roles.PUBLIC
      )
    }
  }

  async function updateRole(role: string | undefined) {
    const queryId = query._id
    if (!role || !queryId) {
      roleId = role || ""
      return
    }
    try {
      for (let level of [PermissionLevel.READ, PermissionLevel.WRITE]) {
        await permissions.save({
          level,
          role,
          resource: queryId,
        })
        if (level === PermissionLevel.READ) {
          roleId = role
          isPublicQuery = role === Constants.Roles.PUBLIC || isPublicQuery
        }
      }
    } catch (error) {
      notifications.error("Error updating role")
    }
    try {
      await readPermissions(queryId)
    } catch (error) {
      notifications.error("Error fetching role")
    }
    resetDisplayRole()
  }

  async function getPermissions(queryToFetch: Query) {
    if (fetched?._id === queryToFetch?._id) {
      loaded = true
      return
    }
    fetched = queryToFetch
    if (!queryToFetch || !queryToFetch._id) {
      roleId = Constants.Roles.BASIC
      isPublicQuery = false
      loaded = true
      return
    }
    try {
      await readPermissions(queryToFetch._id)
    } catch (err) {
      roleId = Constants.Roles.BASIC
      isPublicQuery = false
    }
    loaded = true
  }
</script>

{#if loaded}
  {#if label}
    <Label>{label}</Label>
  {/if}
  <div class="access-control">
    <RoleSelect
      bind:value={displayRoleId}
      onChange={selectRole}
      allowPublic={!isMongo}
      placeholder={isMongo && roleId === Constants.Roles.PUBLIC
        ? "Public (existing)"
        : undefined}
      autoWidth
    />
  </div>
{/if}

<ConfirmDialog
  bind:this={publicConfirmationDialog}
  title="Are you sure?"
  body="Making this query public gives everyone access to run it, regardless of how it is used in an app. It may expose or change data."
  cancelText="Keep restricted"
  okText="Yes, make public"
  onCancel={resetDisplayRole}
  onOk={() => updateRole(Constants.Roles.PUBLIC)}
>
  <br /><br />
  <span class="public-guidance">
    Learn how to avoid public data access in our
    <Link
      href="https://docs.budibase.com/docs/using-public-tables"
      target="_blank"
      rel="noopener noreferrer">using public tables guide</Link
    >
  </span>
</ConfirmDialog>

<style>
  .public-guidance :global(.spectrum-Link) {
    font-size: inherit;
    line-height: inherit;
  }

  .access-control {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--spacing-m);
  }
</style>
