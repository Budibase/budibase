<script lang="ts">
  import { getErrorMessage } from "@/helpers/errors"
  import ConfirmDialog from "@/components/common/ConfirmDialog.svelte"
  import UpdateWorkspaceForm from "@/components/common/UpdateWorkspaceForm.svelte"
  import DeleteModal from "@/components/deploy/DeleteModal.svelte"
  import RevertModal from "@/components/deploy/RevertModal.svelte"
  import VersionModal from "@/components/deploy/VersionModal.svelte"
  import ExportWorkspaceModal from "@/components/start/ExportWorkspaceModal.svelte"
  import ImportWorkspaceModal from "@/components/start/ImportWorkspaceModal.svelte"
  import {
    workspaceStore,
    deploymentStore,
    isOnlyUser,
    recaptchaStore,
  } from "@/stores/builder"
  import { workspacesStore, featureFlags } from "@/stores/portal"
  import { admin } from "@/stores/portal/admin"
  import { licensing } from "@/stores/portal/licensing"
  import {
    Body,
    Button,
    Divider,
    Heading,
    Icon,
    Layout,
    Modal,
    Toggle,
    notifications,
    TooltipPosition,
  } from "@budibase/bbui"
  import CloneResourcesModal from "../_components/CloneResourcesModal.svelte"

  const formatClientVersionForDisplay = (version?: string) =>
    version?.replace(/-cloud(?:\.\d+)?$/, "")

  let versionModal = $state<VersionModal>()
  let exportModal = $state<Modal>()
  let importModal = $state<Modal>()
  let exportPublishedVersion = $state(false)
  let unpublishModal = $state<ConfirmDialog>()
  let revertModal = $state<RevertModal>()
  let deleteModal = $state<DeleteModal>()
  let cloneResourcesModal = $state<CloneResourcesModal>()

  const updateAvailable = $derived(
    $workspaceStore.upgradableVersion !== $workspaceStore.version
  )
  const displayedVersion = $derived(
    formatClientVersionForDisplay($workspaceStore.version)
  )
  const displayedUpgradableVersion = $derived(
    formatClientVersionForDisplay($workspaceStore.upgradableVersion)
  )
  const revertAvailable = $derived($workspaceStore.revertableVersion != null)
  const appRecaptchaEnabled = $derived($recaptchaStore.enabled)
  const hasOnlyOneWorkspace = $derived($workspacesStore.apps.length <= 1)
  const disableDeleteWorkspace = $derived(!$isOnlyUser || hasOnlyOneWorkspace)
  const suppressErrorNotifications = $derived(
    !!$workspaceStore.features?.suppressErrorNotifications
  )
  const deleteWorkspaceTooltip = $derived.by(() => {
    if (hasOnlyOneWorkspace) return "At least one workspace is required."
    if (!$isOnlyUser)
      return "Unavailable - another user is editing this workspace"
  })

  const exportApp = (opts: { published: boolean }) => {
    exportPublishedVersion = opts.published
    exportModal?.show()
  }

  const updateRecaptcha = async () => {
    try {
      const newState = !appRecaptchaEnabled
      await recaptchaStore.setState(newState)
      notifications.success(`Recaptcha ${newState ? "enabled" : "disabled"}`)
    } catch (err) {
      notifications.error(
        `Failed to set recaptcha state: ${getErrorMessage(err)}`
      )
    }
  }

  const updateSuppressErrorNotifications = async () => {
    try {
      const newState = !suppressErrorNotifications
      await workspaceStore.updateWorkspace({
        features: {
          suppressErrorNotifications: newState,
        },
      })
      notifications.success(
        `Frontend error notifications ${newState ? "disabled" : "enabled"}`
      )
    } catch (err) {
      notifications.error(
        `Failed to update notification setting: ${getErrorMessage(err)}`
      )
    }
  }
</script>

<Layout noPadding>
  <Heading size="S">Workspace info</Heading>
  <UpdateWorkspaceForm />
  {#if $deploymentStore.isPublished}
    <Divider noMargin />
    <Heading size="S">Deployment</Heading>
    <div class="row top">
      <Icon
        name="check-circle"
        color="var(--spectrum-global-color-green-400)"
        size="L"
      />
      <Body size="S">
        {$deploymentStore.lastPublished}
      </Body>
    </div>
    <div class="row">
      <Button warning on:click={() => unpublishModal?.show()}>Unpublish</Button>
      <Button secondary on:click={() => revertModal?.show()}
        >Revert changes</Button
      >
    </div>
  {:else}
    <div class="row">
      <Icon
        name="warning"
        color="var(--spectrum-global-color-yellow-400)"
        size="M"
      />
      <Body size="S">
        You haven't published yet, so your apps and automations are not
        available to users
      </Body>
    </div>
    <div class="row">
      <Button
        icon="arrow-circle-up"
        primary
        disabled={$deploymentStore.isPublishing}
        on:click={() => deploymentStore.publishApp()}
      >
        Publish
      </Button>
    </div>
  {/if}
  <Divider noMargin id="version" />
  <Layout gap="XS" noPadding>
    <Heading size="S">Client version</Heading>
    {#if $admin.isDev && !$featureFlags.DEV_USE_CLIENT_FROM_STORAGE}
      <Body size="S">
        You're running the latest client version from your file system, as
        you're in developer mode.
        <br />
        Use the flag DEV_USE_CLIENT_FROM_STORAGE to load from minio instead.
      </Body>
    {:else if updateAvailable}
      <Body size="S">
        {#if displayedVersion && displayedUpgradableVersion && displayedVersion === displayedUpgradableVersion}
          The workspace is currently using version
          <strong>{displayedVersion}</strong>. A newer client build is
          available.
        {:else}
          The workspace is currently using version
          <strong>{displayedVersion}</strong>
          but version <strong>{displayedUpgradableVersion}</strong> is available.
        {/if}
        <br />
        Updates can contain new features, performance improvements and bug fixes.
      </Body>
      <div class="buttons">
        <Button
          cta
          on:click={() => versionModal?.show()}
          disabled={!$isOnlyUser}
          tooltip={$isOnlyUser
            ? null
            : "Unavailable - another user is editing this workspace"}
        >
          Update version
        </Button>
      </div>
    {:else if $admin.isDev}
      <Body size="S">
        <strong> Dev mode is enabled.</strong>
        <br />
        The workspace is currently using the latest version, but you can load your
        local changes.
      </Body>
      <div class="buttons">
        <Button
          cta
          on:click={() => versionModal?.show()}
          disabled={!$isOnlyUser}
          tooltip={$isOnlyUser
            ? null
            : "Unavailable - another user is editing this app"}
        >
          Publish local changes
        </Button>
      </div>
    {:else}
      <Body size="S">
        The workspace is currently using version
        <strong>{displayedVersion}</strong>.
        <br />
        The client updates automatically with Budibase.
      </Body>
      {#if revertAvailable}
        <div class="buttons">
          <Button
            secondary
            on:click={() => versionModal?.show()}
            disabled={!$isOnlyUser}
            tooltip={$isOnlyUser
              ? null
              : "Unavailable - another user is editing this workspace"}
          >
            Revert version
          </Button>
        </div>
      {/if}
    {/if}
  </Layout>
  <Divider noMargin />
  <Layout noPadding gap="XS">
    <Heading size="XS">Export</Heading>
    <Body size="S">
      Export your workspace for backup or to share it with someone else
    </Body>
  </Layout>
  <div class="row">
    <Button secondary on:click={() => exportApp({ published: false })}>
      Export latest edited workspace
    </Button>
    <Button
      secondary
      disabled={!$deploymentStore.isPublished}
      on:click={() => exportApp({ published: true })}
    >
      Export latest published workspace
    </Button>
  </div>
  <Divider noMargin />
  <Layout noPadding gap="XS">
    <Heading size="S">Import</Heading>
    <Body size="S">Import an export bundle to update this workspace</Body>
  </Layout>
  <div class="row">
    <Button secondary on:click={() => importModal?.show()}
      >Import workspace</Button
    >
  </div>
  <Divider noMargin />
  <Layout noPadding gap="XS">
    <Heading size="XS">Copy resources</Heading>
    <Body size="S">Copy resources from this workspace to another one</Body>
  </Layout>
  <div class="row">
    <Button secondary on:click={() => cloneResourcesModal?.show()}>
      Copy resources
    </Button>
    <CloneResourcesModal bind:this={cloneResourcesModal} />
  </div>
  <Divider noMargin />
  <Layout noPadding gap="XS">
    <Heading size="S">Notifications</Heading>
    <Body size="S">
      Suppress runtime frontend error notifications in published apps. Errors
      are still logged to browser console.
    </Body>
  </Layout>
  <div class="row">
    <Toggle
      text="Suppress frontend error notifications"
      value={suppressErrorNotifications}
      on:change={updateSuppressErrorNotifications}
    />
  </div>
  <Divider noMargin />
  <Layout noPadding gap="XS">
    <div class="row">
      <Heading size="S">Recaptcha</Heading>
      {#if !$licensing.recaptchaEnabled}
        <Icon name="lock" />
      {/if}
    </div>
    {#if !$licensing.recaptchaEnabled}
      <Body size="S"
        >Recaptcha support is included with enterprise licenses</Body
      >
    {:else if !$recaptchaStore.available}
      <Body size="S"
        >Please configure Recaptcha keys to enable this protection</Body
      >
    {:else}
      <Body size="S">Enable recaptcha protection for all pages</Body>
    {/if}
  </Layout>
  <div>
    {#if $licensing.recaptchaEnabled && $recaptchaStore.available}
      <Button secondary on:click={updateRecaptcha}
        >{appRecaptchaEnabled ? "Disable" : "Enable"}</Button
      >
    {/if}
  </div>
  <Divider noMargin />
  <Heading size="XS">Danger zone</Heading>
  <div class="row">
    <Button
      warning
      disabled={disableDeleteWorkspace}
      on:click={() => {
        deleteModal?.show()
      }}
      tooltip={deleteWorkspaceTooltip}
      tooltipPosition={TooltipPosition.Right}
    >
      Delete workspace
    </Button>
  </div>
</Layout>

<VersionModal bind:this={versionModal} hideIcon={true} />

<Modal bind:this={exportModal}>
  <ExportWorkspaceModal
    appId={$workspaceStore.appId}
    published={exportPublishedVersion}
  />
</Modal>

<Modal bind:this={importModal}>
  <ImportWorkspaceModal app={$workspaceStore} />
</Modal>

<ConfirmDialog
  bind:this={unpublishModal}
  title="Confirm unpublish"
  okText="Unpublish"
  onOk={deploymentStore.unpublishApp}
>
  Are you sure you want to unpublish the workspace
  <b>{$workspaceStore.name}</b>?

  <p>This will make all apps and automations in this workspace unavailable</p>
</ConfirmDialog>

<RevertModal bind:this={revertModal} />

<DeleteModal
  bind:this={deleteModal}
  appId={$workspaceStore.appId}
  appName={$workspaceStore.name}
/>

<style>
  .row {
    display: flex;
    gap: var(--spacing-m);
  }
  .buttons {
    margin-top: var(--spacing-xl);
  }
</style>
