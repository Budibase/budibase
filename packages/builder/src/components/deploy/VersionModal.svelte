<script lang="ts">
  import {
    Body,
    Button,
    Link,
    Modal,
    ModalContent,
    notifications,
    ProgressCircle,
    StatusLight,
  } from "@budibase/bbui"

  import { API } from "@/api"
  import { CHANGELOG_URL } from "@/constants"
  import { getErrorMessage } from "@/helpers/errors"
  import { workspaceStore, initialise } from "@/stores/builder"
  import { admin } from "@/stores/portal"

  interface Props {
    onComplete?: () => void
    hideIcon?: boolean
  }

  let { onComplete = () => {}, hideIcon = false }: Props = $props()

  const formatClientVersionForDisplay = (version?: string) =>
    version?.replace(/-cloud(?:\.\d+)?$/, "")

  export function show() {
    updateModal.show()
  }

  export function hide() {
    updateModal.hide()
  }

  let updateModal: Modal

  const appId = $derived($workspaceStore.appId)
  const updateAvailable = $derived(
    Boolean(
      $workspaceStore.upgradableVersion &&
        $workspaceStore.version &&
        $workspaceStore.upgradableVersion !== $workspaceStore.version
    ) || $admin.isDev
  )
  const revertAvailable = $derived($workspaceStore.revertableVersion != null)
  const displayedVersion = $derived(
    formatClientVersionForDisplay($workspaceStore.version)
  )
  const displayedUpgradableVersion = $derived(
    formatClientVersionForDisplay($workspaceStore.upgradableVersion)
  )
  const displayedRevertableVersion = $derived(
    formatClientVersionForDisplay($workspaceStore.revertableVersion)
  )

  const refreshAppPackage = async () => {
    try {
      const pkg = await API.fetchAppPackage(appId)
      await initialise(pkg)
    } catch (error) {
      notifications.error("Error fetching app package")
    }
  }

  const update = async () => {
    try {
      await API.updateAppClientVersion(appId)

      // Don't wait for the async refresh, since this causes modal flashing
      refreshAppPackage()
      notifications.success(
        `App updated successfully to version ${formatClientVersionForDisplay($workspaceStore.upgradableVersion)}`
      )
      onComplete()
    } catch (err) {
      notifications.error(getErrorMessage(err || "Error updating app"))
    }
    updateModal.hide()
  }

  let reverting = $state(false)
  const revert = async () => {
    reverting = true
    try {
      await API.revertAppClientVersion(appId)

      // Don't wait for the async refresh, since this causes modal flashing
      refreshAppPackage()
      notifications.success(
        `Workspace reverted successfully to version ${formatClientVersionForDisplay($workspaceStore.revertableVersion)}`
      )
    } catch (err) {
      notifications.error(getErrorMessage(err || "Error reverting app"))
    } finally {
      reverting = false
    }
    updateModal.hide()
  }
</script>

{#if !hideIcon && updateAvailable}
  <StatusLight hoverable on:click={show} notice>Update</StatusLight>
{/if}
<Modal bind:this={updateModal}>
  <ModalContent
    title={"Client version"}
    confirmText="Update"
    cancelText={updateAvailable ? "Cancel" : "Close"}
    onConfirm={update}
    showConfirmButton={updateAvailable}
  >
    <div slot="footer">
      {#if revertAvailable}
        <Button quiet secondary on:click={revert} disabled={reverting}>
          {#if reverting}
            <ProgressCircle overBackground={true} size="S" />
          {:else}
            Revert
          {/if}
        </Button>
      {/if}
    </div>
    {#if updateAvailable}
      <Body size="S">
        {#if displayedVersion && displayedUpgradableVersion && displayedVersion === displayedUpgradableVersion}
          This workspace is currently using version <b>{displayedVersion}</b>. A
          newer client build is available.
        {:else}
          This workspace is currently using version
          <b>{displayedVersion}</b>, but version
          <b>{displayedUpgradableVersion}</b> is available.
        {/if}
        After this update, the workspace will automatically use the client included
        with each Budibase release.
      </Body>
    {:else}
      <Body size="S">
        This workspace is currently using version
        <b>{displayedVersion}</b> which is the latest version available.
      </Body>
    {/if}
    <Body size="S">
      Find the changelog for the latest release
      <span class="changelog-link-size">
        <Link href={CHANGELOG_URL} target="_blank">here</Link>
      </span>
    </Body>
    {#if revertAvailable}
      <Body size="S">
        You can revert this workspace to client version
        <b>{displayedRevertableVersion}</b>
        if you're experiencing issues with the current version.
      </Body>
    {/if}
  </ModalContent>
</Modal>

<style>
  .changelog-link-size {
    --spectrum-link-primary-m-text-size: var(
      --spectrum-alias-font-size-default
    );
  }
</style>
