<script lang="ts">
  import { onMount } from "svelte"
  import { API } from "@/api"
  import {
    Body,
    Input,
    notifications,
    Layout,
    Button,
    Select,
    Heading,
    CopyInput,
    Divider,
    Label,
    ButtonGroup,
    Modal,
  } from "@budibase/bbui"
  import { auth } from "@/stores/portal/auth"
  import { admin } from "@/stores/portal/admin"
  import { themeStore } from "@/stores/portal/theme"
  import { userPreferences } from "@/stores/preferences"
  import type { ScreenLayoutType } from "@budibase/types"
  import { ThemeOptions, helpers } from "@budibase/shared-core"
  import ChangePasswordModal from "@budibase/frontend-core/src/components/ChangePasswordModal.svelte"

  const { accountPortalAccountUrl } = helpers

  let updating = $state(false)
  let apiKey = $state<string>()
  let updatePasswordModal = $state<Modal>()
  const layoutOptions: { label: string; value: ScreenLayoutType }[] = [
    { label: "Grid", value: "grid" },
    { label: "Flex", value: "flex" },
  ]

  const isOwner = $derived($auth.accountPortalAccess && $admin.cloud)
  const user = $derived($auth.user)
  let firstName = $derived(user?.firstName)
  let lastName = $derived(user?.lastName)
  const altered = $derived(
    firstName !== user?.firstName || lastName !== user?.lastName
  )

  const updateInfo = async () => {
    updating = true
    try {
      await API.updateSelf({ firstName, lastName })
      notifications.success("Information updated successfully")
      // Refresh cached user
      await auth.getSelf()
    } catch (error) {
      console.error(error)
      notifications.error("Failed to update information")
    }
    updating = false
  }

  async function generateAPIKey() {
    try {
      apiKey = await auth.generateAPIKey()
      notifications.success("New API key generated")
    } catch (err) {
      notifications.error("Unable to generate new API key")
    }
  }

  onMount(async () => {
    try {
      apiKey = await auth.fetchAPIKey()
    } catch (err) {
      notifications.error("Unable to fetch API key")
    }
  })

  const updateDefaultLayout = async (layout: ScreenLayoutType) => {
    try {
      await userPreferences.updateDefaultLayout(layout)
      notifications.success("Default layout updated")
    } catch (error) {
      console.error(error)
      notifications.error("Failed to update default layout")
    }
  }
</script>

<Layout gap="S" noPadding>
  <Layout gap="S" noPadding>
    <Heading size="XS">Profile</Heading>
    <Body size="S">
      Personalise the platform by adding your first name and last name.
    </Body>
    <div class="form">
      <Layout gap="S" noPadding>
        <div class="form-row">
          <Label>Email</Label>
          <Input disabled value={user?.email || ""} />
        </div>
        <div class="form-row">
          <Label>First name</Label>
          <Input bind:value={firstName} />
        </div>
        <div class="form-row">
          <Label>Last name</Label>
          <Input bind:value={lastName} />
        </div>
        <div>
          <ButtonGroup>
            <Button cta on:click={updateInfo} disabled={!altered || updating}>
              Save
            </Button>
            {#if !$auth.isSSO}
              <Button
                secondary
                on:click={() => {
                  if (isOwner) {
                    window.location.href = accountPortalAccountUrl(
                      $admin.accountPortalUrl
                    )
                  } else {
                    updatePasswordModal?.show()
                  }
                }}
              >
                Update password
              </Button>
            {/if}
          </ButtonGroup>
        </div>
      </Layout>
    </div>
  </Layout>
  <Divider noMargin />
  <Layout gap="S" noPadding>
    <Heading size="XS">Theme</Heading>
    <Body size="S">Update the Budibase portal theme</Body>
    <div class="form">
      <Select
        options={ThemeOptions}
        bind:value={$themeStore.theme}
        getOptionLabel={x => x.name}
        getOptionValue={x => x.id}
      />
    </div>
  </Layout>
  <Divider noMargin />
  <Layout gap="S" noPadding>
    <Heading size="XS">Layout</Heading>
    <Body size="S">Default layout type for screens and containers</Body>
    <div class="form">
      <Select
        placeholder={false}
        options={layoutOptions}
        getOptionLabel={option => option.label}
        getOptionValue={option => option.value}
        value={$userPreferences.defaultLayout}
        loading={$userPreferences.savingDefaultLayout}
        disabled={$userPreferences.savingDefaultLayout}
        on:change={event => updateDefaultLayout(event.detail)}
      />
    </div>
  </Layout>
  <Divider noMargin />
  <Layout gap="S" noPadding>
    <Heading size="XS">API Key</Heading>
    <Body size="S">Your API key for accessing the Budibase public API:</Body>
    <div class="form">
      <Layout gap="S" noPadding>
        <CopyInput bind:value={apiKey} />
        <div>
          <Button secondary on:click={generateAPIKey}>Regenerate</Button>
        </div>
      </Layout>
    </div>
  </Layout>
</Layout>

<Modal bind:this={updatePasswordModal}>
  <ChangePasswordModal
    {API}
    passwordPolicy={$admin.passwordPolicy}
    on:save={() => auth.getSelf()}
  />
</Modal>

<style>
  .form {
    width: 70%;
    max-width: 70%;
  }
  .form-row {
    display: grid;
    grid-template-columns: 120px 1fr;
    grid-gap: var(--spacing-l);
    align-items: center;
  }
</style>
