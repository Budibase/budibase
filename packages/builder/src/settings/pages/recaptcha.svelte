<script lang="ts">
  import {
    Body,
    Button,
    Divider,
    Input,
    Label,
    Layout,
    notifications,
  } from "@budibase/bbui"
  import { auth, licensing } from "@/stores/portal"
  import { redirect } from "@roxi/routify"
  import { sdk, BUILDER_URLS } from "@budibase/shared-core"
  import { ConfigType, type RecaptchaConfig } from "@budibase/types"
  import { API } from "@/api"
  import { getErrorMessage } from "@/helpers/errors"
  import { onMount } from "svelte"
  import LockedFeature from "@/pages/builder/_components/LockedFeature.svelte"
  import RouteActions from "@/settings/components/RouteActions.svelte"
  import { recaptchaStore } from "@/stores/builder"

  $redirect

  let loading = $state(false)

  // Only admins allowed here
  $effect(() => {
    if (!sdk.users.isAdmin($auth.user)) {
      $redirect(BUILDER_URLS.WORKSPACES)
    }
  })

  let values = $state<{ siteKey?: string; secretKey?: string }>({
    siteKey: "",
    secretKey: "",
  })

  const configComplete = $derived(values.siteKey && values.secretKey)
  const recaptchaEnabled = $derived($licensing.recaptchaEnabled)

  async function saveConfig() {
    // shouldn't error under normal conditions
    if (!values.siteKey || !values.secretKey) {
      throw new Error("Recaptcha config not completed")
    }
    try {
      loading = true
      let recaptchaConfig: RecaptchaConfig = {
        type: ConfigType.RECAPTCHA,
        config: {
          siteKey: values.siteKey,
          secretKey: values.secretKey,
        },
      }
      await API.saveConfig(recaptchaConfig)
      recaptchaStore.setAvailable(true)
      notifications.success(`Recaptcha configuration updated`)
    } catch (err) {
      notifications.error(
        getErrorMessage(err) || "Failed to updated recaptcha configuration"
      )
    } finally {
      loading = false
    }
  }

  onMount(async () => {
    try {
      const recaptchaConfig = (await API.getConfig(
        ConfigType.RECAPTCHA
      )) as RecaptchaConfig
      values = {
        siteKey: recaptchaConfig.config.siteKey,
        secretKey: recaptchaConfig.config.secretKey,
      }
    } catch (err) {
      // ignore - doesn't exist yet
    }
  })
</script>

<LockedFeature
  planType={"Enterprise"}
  enabled={recaptchaEnabled}
  title={"Recaptcha"}
  description={"Configuration for app level Recaptcha protection"}
  upgradeButtonClick={async () => {
    licensing.goToUpgradePage()
  }}
  showContentWhenDisabled
>
  <Layout noPadding>
    {#if recaptchaEnabled}
      <Layout gap="XS" noPadding>
        <Body size="S">Configuration for app level Recaptcha protection</Body>
      </Layout>
      <Divider noMargin />
    {/if}
    <div class="fields">
      <div class="field">
        <Label size="L">Site key</Label>
        <Input bind:value={values.siteKey} disabled={!recaptchaEnabled} />
      </div>
      <div class="field">
        <Label size="L">Secret key</Label>
        <Input
          type="password"
          bind:value={values.secretKey}
          disabled={!recaptchaEnabled}
        />
      </div>
    </div>
    {#if recaptchaEnabled}
      <RouteActions>
        <Button
          disabled={loading || !configComplete}
          on:click={() => saveConfig()}
          cta
        >
          Save
        </Button>
      </RouteActions>
    {/if}
  </Layout>
</LockedFeature>

<style>
  .fields {
    display: grid;
    grid-gap: var(--spacing-s);
  }
  .field {
    display: grid;
    grid-template-columns: 120px 1fr;
    grid-gap: var(--spacing-l);
    align-items: center;
  }
</style>
