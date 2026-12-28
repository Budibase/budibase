<script lang="ts">
  import type { Snippet } from "svelte"
  import { get } from "svelte/store"
  import { goto as gotoStore } from "@roxi/routify"
  import {
    ActionMenu,
    MenuItem,
    Icon,
    Modal,
    PopoverAlignment,
  } from "@budibase/bbui"
  import { admin, auth } from "@/stores/portal"
  import { helpers, BUILDER_URLS } from "@budibase/shared-core"
  import ProfileModal from "@budibase/frontend-core/src/components/ProfileModal.svelte"
  import ChangePasswordModal from "@budibase/frontend-core/src/components/ChangePasswordModal.svelte"
  import ThemeModal from "@/components/settings/ThemeModal.svelte"
  import APIKeyModal from "@/components/settings/APIKeyModal.svelte"
  import { UserAvatar } from "@budibase/frontend-core"
  import { API } from "@/api"

  interface Props {
    align?: PopoverAlignment
    children?: Snippet<[boolean]>
  }

  let { align = PopoverAlignment.Right, children }: Props = $props()

  let themeModal: Modal
  let profileModal: Modal
  let updatePasswordModal: Modal
  let apiKeyModal: Modal

  const goto = get(gotoStore)
  const { accountPortalAccountUrl } = helpers

  const isOwner = $derived($auth.accountPortalAccess && $admin.cloud)

  const logout = async () => {
    try {
      await auth.logout()
    } catch {
      // Swallow error and do nothing
    }
  }
</script>

<ActionMenu {align}>
  <svelte:fragment slot="control" let:open>
    {#if children}
      {@render children(open)}
    {:else}
      <div class="user-dropdown">
        <UserAvatar size="M" user={$auth.user} showTooltip={false} />
        <Icon size="L" name="caret-down" />
      </div>
    {/if}
  </svelte:fragment>

  <MenuItem icon="user-gear" on:click={() => profileModal.show()}>
    My profile
  </MenuItem>
  <MenuItem icon="moon" on:click={() => themeModal.show()}>Theme</MenuItem>
  {#if !$auth.isSSO}
    <MenuItem
      icon="lock"
      on:click={() => {
        if (isOwner) {
          window.location.href = accountPortalAccountUrl(
            $admin.accountPortalUrl
          )
        } else {
          updatePasswordModal.show()
        }
      }}
    >
      Update password
    </MenuItem>
  {/if}
  <MenuItem icon="key" on:click={() => apiKeyModal.show()}>
    View API key
  </MenuItem>
  <MenuItem icon="code" on:click={() => goto(BUILDER_URLS.APPS)}>
    Close developer mode
  </MenuItem>
  <MenuItem icon="sign-out" on:click={logout}>Log out</MenuItem>
</ActionMenu>

<Modal bind:this={themeModal}>
  <ThemeModal />
</Modal>
<Modal bind:this={profileModal}>
  <ProfileModal {API} user={$auth.user} on:save={() => auth.getSelf()} />
</Modal>
<Modal bind:this={updatePasswordModal}>
  <ChangePasswordModal
    {API}
    passwordPolicy={$admin.passwordPolicy}
    on:save={() => auth.getSelf()}
  />
</Modal>
<Modal bind:this={apiKeyModal}>
  <APIKeyModal />
</Modal>

<style>
  .user-dropdown {
    display: flex;
    flex-direction: row;
    justify-content: flex-end;
    align-items: center;
    gap: var(--spacing-xs);
    transition: filter 130ms ease-out;
  }
  .user-dropdown:hover {
    cursor: pointer;
    filter: brightness(110%);
  }
</style>
