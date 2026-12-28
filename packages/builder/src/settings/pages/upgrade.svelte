<script lang="ts">
  import { onMount } from "svelte"
  import type { GetInstallInfo } from "@budibase/types"
  import { getErrorMessage } from "@/helpers/errors"
  import {
    Body,
    CopyInput,
    Divider,
    Layout,
    Heading,
    Link,
    Button,
    Input,
    Label,
    ButtonGroup,
    notifications,
    File as FileInput,
  } from "@budibase/bbui"
  import { auth } from "@/stores/portal/auth"
  import { admin } from "@/stores/portal/admin"
  import { licensing } from "@/stores/portal/licensing"
  import { processStringSync } from "@budibase/string-templates"
  import DeleteLicenseKeyModal from "@/components/portal/licensing/DeleteLicenseKeyModal.svelte"
  import { API } from "@/api"
  import { sdk, helpers } from "@budibase/shared-core"
  import { getFormattedPlanName } from "@/helpers/planTitle"
  import Spinner from "@/components/common/Spinner.svelte"

  const license = $derived($auth.user?.license)
  const refreshedAt = $derived.by(() => {
    if (!license || !("refreshedAt" in license)) return
    const value = license.refreshedAt
    if (typeof value !== "string" && typeof value !== "number") return
    const date = new Date(value)
    if (!Number.isNaN(date.getTime())) return date
  })
  const { accountPortalUpgradeUrl } = helpers
  const upgradeUrl = $derived(accountPortalUpgradeUrl($admin.accountPortalUrl))

  // LICENSE KEY

  let activatingLicense = $state(false)
  let licenseKeyDisabled = $state(false)
  const licenseKeyType = $derived(licenseKeyDisabled ? "password" : "text")
  let licenseKey = $state("")
  const activateDisabled = $derived(
    !licenseKey || licenseKeyDisabled || activatingLicense
  )
  let deleteLicenseKeyModal = $state<DeleteLicenseKeyModal>()

  // OFFLINE

  let offlineLicenseIdentifier = $state("")
  let offlineLicense = $state<File>()
  let processingOfflineLicense = $state(false)
  const offlineLicenseExtensions = [".txt"]

  let installInfo = $state<GetInstallInfo>()
  let refreshingLicense = $state(false)

  // LICENSE KEY

  const getLicenseKey = async () => {
    try {
      if (await API.getLicenseKey()) {
        licenseKey = "**********************************************"
        licenseKeyDisabled = true
      }
    } catch (e) {
      console.error(e)
      notifications.error("Error retrieving license key")
    }
  }

  const activateLicenseKey = async () => {
    activatingLicense = true
    try {
      await API.activateLicenseKey(licenseKey)
      await auth.getSelf()
      await getLicenseKey()
      notifications.success("Successfully activated")
    } catch (e) {
      console.error(e)
      if (e && typeof e === "object" && "status" in e && e.status === 409) {
        notifications.error(getErrorMessage(e))
      } else {
        notifications.error("Error activating license key")
      }
    } finally {
      activatingLicense = false
    }
  }

  const deleteLicenseKey = async () => {
    try {
      await API.deleteLicenseKey()
      await auth.getSelf()
      await getLicenseKey()
      // reset the form
      licenseKey = ""
      licenseKeyDisabled = false
      notifications.success("Offline license removed")
    } catch (e) {
      console.error(e)
      notifications.error("Error deleting license key")
    }
  }

  // OFFLINE LICENSE

  const getOfflineLicense = async () => {
    try {
      const license = await API.getOfflineLicense()
      offlineLicense = license ? new File([], "license") : undefined
    } catch (e) {
      console.error(e)
      notifications.error("Error loading offline license")
    }
  }

  const getOfflineLicenseIdentifier = async () => {
    try {
      const res = await API.getOfflineLicenseIdentifier()
      offlineLicenseIdentifier = res.identifierBase64
    } catch (e) {
      console.error(e)
      notifications.error("Error loading installation identifier")
    }
  }

  async function activateOfflineLicense(offlineLicenseToken: string) {
    try {
      await API.activateOfflineLicense(offlineLicenseToken)
      await auth.getSelf()
      notifications.success("Successfully activated")
    } catch (e) {
      console.error(e)
      notifications.error(
        getErrorMessage(e) || "Error activating offline license"
      )
    } finally {
      processingOfflineLicense = false
      await getOfflineLicense()
    }
  }

  async function deleteOfflineLicense() {
    try {
      await API.deleteOfflineLicense()
      await auth.getSelf()
      notifications.success("Successfully removed ofline license")
    } catch (e) {
      console.error(e)
      notifications.error("Error upload offline license")
    } finally {
      processingOfflineLicense = false
      await getOfflineLicense()
    }
  }

  async function onOfflineLicenseChange(event: CustomEvent<File | undefined>) {
    processingOfflineLicense = true
    if (!event.detail) {
      await deleteOfflineLicense()
      return
    }
    try {
      await activateOfflineLicense(await event.detail.text())
    } catch (error) {
      processingOfflineLicense = false
      notifications.error(getErrorMessage(error))
    }
  }

  const refresh = async () => {
    refreshingLicense = true
    try {
      await API.refreshLicense()
      await auth.getSelf()
      // Update the licensing store to ensure feature gates are reset
      licensing.setLicense()
      notifications.success("Refreshed license")
    } catch (err) {
      console.error(err)
      notifications.error("Error refreshing license")
    } finally {
      refreshingLicense = false
    }
  }

  onMount(async () => {
    if ($admin.offlineMode) {
      await Promise.all([getOfflineLicense(), getOfflineLicenseIdentifier()])
    } else {
      await getLicenseKey()
      installInfo = (await API.getInstallInfo()) || undefined
    }
  })
</script>

{#if license && sdk.users.isAdmin($auth.user)}
  <DeleteLicenseKeyModal
    bind:this={deleteLicenseKeyModal}
    onConfirm={deleteLicenseKey}
  />
  <Layout gap="S" noPadding>
    <Layout gap="XS" noPadding>
      <Body size="S">
        {#if license.plan.type === "free"}
          Upgrade your Budibase installation to unlock additional features. To
          subscribe to a plan visit your
          <Link href={upgradeUrl}>account</Link>.
        {:else}
          To manage your plan visit your
          <Link href={upgradeUrl}>account</Link>
        {/if}
      </Body>
    </Layout>
    <Divider noMargin />
    {#if $admin.offlineMode}
      <Layout gap="XS" noPadding>
        <Heading size="XS">Installation identifier</Heading>
        <Body size="S"
          >Share this with support@budibase.com to obtain your offline license</Body
        >
      </Layout>
      <Layout noPadding>
        <div class="identifier-input">
          <CopyInput value={offlineLicenseIdentifier} />
        </div>
      </Layout>
      <Divider noMargin />
      <Layout gap="XS" noPadding>
        <Heading size="XS">License</Heading>
        <Body size="S">Upload your license to activate your plan</Body>
      </Layout>
      <Layout noPadding>
        <div>
          <FileInput
            title="Upload license"
            extensions={offlineLicenseExtensions}
            value={offlineLicense}
            loading={processingOfflineLicense}
            hideButtonWhenSet={true}
            on:change={onOfflineLicenseChange}
            allowClear={true}
          />
        </div>
      </Layout>
    {:else}
      <Layout gap="XS" noPadding>
        <Heading size="XS">Activate</Heading>
        <Body size="S">Enter your license key below to activate your plan</Body>
      </Layout>
      <Layout noPadding>
        <div class="fields">
          <div class="field">
            <Label size="L">License key</Label>
            <Input
              bind:value={licenseKey}
              type={licenseKeyType}
              disabled={licenseKeyDisabled}
            />
          </div>
        </div>
        <ButtonGroup gap="M">
          <Button cta on:click={activateLicenseKey} disabled={activateDisabled}>
            Activate
          </Button>
          {#if licenseKey}
            <Button warning on:click={() => deleteLicenseKeyModal?.show()}>
              Delete
            </Button>
          {/if}
        </ButtonGroup>
      </Layout>
    {/if}
    <Divider noMargin />
    <Layout gap="XS" noPadding>
      <Heading size="XS">Plan</Heading>
      <Layout noPadding gap="S">
        <Body size="S"
          >You are currently on the <b
            >{getFormattedPlanName(license.plan.type)}</b
          ></Body
        >
        <div>
          <Body size="S"
            >If you purchase or update your plan on the account portal, click
            the refresh button to sync those changes.</Body
          >
        </div>
      </Layout>
      <div class="refresh-button">
        <Button primary on:click={refresh} disabled={refreshingLicense}>
          <div class="button-content">
            {#if refreshingLicense}
              <Spinner size="10" />
            {/if}
            Refresh
          </div>
        </Button>
      </div>
      {#if refreshedAt}
        <Body size="XS">
          {processStringSync("Updated {{ duration time 'millisecond' }} ago", {
            time: Date.now() - refreshedAt.getTime(),
          })}
        </Body>
      {/if}
    </Layout>

    {#if !$admin.offlineMode}
      <Divider />
      <Layout gap="XS" noPadding>
        <Heading size="XS">
          <div class="split-heading">
            <span> Installation </span>
            <span>{installInfo?.version ? `v${installInfo.version}` : ""}</span>
          </div>
        </Heading>
      </Layout>
      <Layout noPadding gap="S">
        <Body size="S">Useful information to share with the support team.</Body>
        <Layout paddingX="none">
          <div class="fields">
            <div class="field">
              <Label size="L">Install ID</Label>
              <CopyInput value={installInfo?.installId} />
            </div>
          </div>
        </Layout>
      </Layout>
    {/if}
  </Layout>
{/if}

<style>
  .fields {
    display: grid;
    grid-gap: var(--spacing-m);
  }
  .field {
    display: grid;
    grid-template-columns: 100px 1fr;
    grid-gap: var(--spacing-l);
    align-items: center;
  }
  .identifier-input {
    width: 300px;
  }
  .refresh-button {
    margin: 12px 0;
  }
  .button-content {
    display: flex;
    align-items: center;
    gap: var(--spacing-m);
  }
  .split-heading {
    display: flex;
    justify-content: space-between;
  }
</style>
