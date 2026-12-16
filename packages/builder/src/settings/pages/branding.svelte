<script lang="ts">
  import { onMount } from "svelte"
  import type {
    SettingsBrandingConfig,
    SettingsInnerConfig,
  } from "@budibase/types"
  import {
    Layout,
    Heading,
    Body,
    Divider,
    File as FileInput,
    notifications,
    Button,
    Toggle,
    Input,
    Label,
    TextArea,
  } from "@budibase/bbui"
  import { auth } from "@/stores/portal/auth"
  import { organisation } from "@/stores/portal/organisation"
  import { licensing } from "@/stores/portal/licensing"
  import LockedFeature from "@/pages/builder/_components/LockedFeature.svelte"
  import RouteActions from "@/settings/components/RouteActions.svelte"

  import { API } from "@/api"
  import { sdk } from "@budibase/shared-core"

  const imageExtensions = [
    ".png",
    ".tiff",
    ".gif",
    ".raw",
    ".jpg",
    ".jpeg",
    ".svg",
    ".bmp",
    ".jfif",
  ]

  const faviconExtensions = [".png", ".ico", ".gif"]

  interface BrandingConfig
    extends SettingsBrandingConfig,
      Pick<SettingsInnerConfig, "logoUrl"> {}

  let mounted = $state(false)
  let saving = $state(false)
  let updated = $state(false)
  let config = $state<BrandingConfig>({})
  let logoFile = $state<File>()
  let faviconFile = $state<File>()
  const brandingEnabled = $derived($licensing.brandingEnabled)

  const logo = $derived(config.logoUrl ? new File([], "Logo") : undefined)
  const favicon = $derived(
    config.faviconUrl ? new File([], "Favicon") : undefined
  )

  const preview = (getFile: () => File | undefined) => {
    let url = $state<string>()
    $effect(() => {
      const file = getFile()
      const current = file && URL.createObjectURL(file)
      url = current
      return () => {
        if (current) URL.revokeObjectURL(current)
      }
    })
    return () => url
  }

  const logoPreview = preview(() => logoFile)
  const faviconPreview = preview(() => faviconFile)

  const update = (changes: BrandingConfig) => {
    Object.assign(config, changes)
    updated = true
  }

  async function saveFiles() {
    if (logoFile) {
      const data = new FormData()
      data.append("file", logoFile)
      await API.uploadLogo(data)
      logoFile = undefined
      config.logoUrl = undefined
    }
    if (faviconFile) {
      const data = new FormData()
      data.append("file", faviconFile)
      await API.uploadFavicon(data)
      faviconFile = undefined
      config.faviconUrl = undefined
    }
  }

  async function saveConfig() {
    saving = true

    try {
      await saveFiles()
    } catch (error) {
      notifications.error(
        logoFile ? "Error uploading logo" : "Error uploading favicon"
      )
      saving = false
      return
    }

    try {
      const changes = $state.snapshot(config)
      const fields = [
        "metaTitle",
        "platformTitle",
        "loginButton",
        "loginHeading",
        "metaDescription",
        "metaImageUrl",
      ] as const
      for (const field of fields) {
        changes[field] = changes[field] ? changes[field].trim() : undefined
      }
      await organisation.save(changes)
      await init()
      updated = false
      notifications.success("Branding settings updated")
    } catch (e) {
      console.error("Branding updated failed", e)
      notifications.error("Branding updated failed")
    } finally {
      saving = false
    }
  }

  async function init() {
    if (!$organisation.loaded) {
      await organisation.init()
    }
    config = {
      faviconUrl: $organisation.faviconUrl,
      logoUrl: $organisation.logoUrl,
      platformTitle: $organisation.platformTitle,
      emailBrandingEnabled: $organisation.emailBrandingEnabled,
      loginHeading: $organisation.loginHeading,
      loginButton: $organisation.loginButton,
      metaDescription: $organisation.metaDescription,
      metaImageUrl: $organisation.metaImageUrl,
      metaTitle: $organisation.metaTitle,
    }
  }

  onMount(async () => {
    await init()
    mounted = true
  })
</script>

<LockedFeature
  title={"Branding"}
  planType={"Premium"}
  description={"Add and manage branding for your account"}
  enabled={brandingEnabled}
  upgradeButtonClick={async () => {
    licensing.goToUpgradePage()
  }}
  showContentWhenDisabled
>
  {#if sdk.users.isAdmin($auth.user) && mounted}
    <Layout noPadding gap="S">
      <div class="branding fields">
        <div class="field">
          <Label size="L">Logo</Label>
          <FileInput
            title="Upload image"
            handleFileTooLarge={() => {
              notifications.warning("File too large. 20mb limit")
            }}
            extensions={imageExtensions}
            previewUrl={logoPreview() || config.logoUrl}
            on:change={e => {
              logoFile = e.detail || undefined
              if (!logoFile) config.logoUrl = ""
              updated = true
            }}
            value={logoFile || logo}
            disabled={!brandingEnabled || saving}
            allowClear={true}
          />
        </div>

        <div class="field">
          <Label size="L">Favicon</Label>
          <FileInput
            title="Upload image"
            handleFileTooLarge={() => {
              notifications.warning("File too large. 20mb limit")
            }}
            extensions={faviconExtensions}
            previewUrl={faviconPreview() || config.faviconUrl}
            on:change={e => {
              faviconFile = e.detail || undefined
              if (!faviconFile) config.faviconUrl = ""
              updated = true
            }}
            value={faviconFile || favicon}
            disabled={!brandingEnabled || saving}
            allowClear={true}
          />
        </div>
        <div class="field">
          <Label size="L">Title</Label>
          <Input
            on:change={e => update({ platformTitle: e.detail || "" })}
            value={config.platformTitle || ""}
            disabled={!brandingEnabled || saving}
          />
        </div>
        <div>
          <Toggle
            text={"Remove Budibase brand from emails"}
            on:change={e => update({ emailBrandingEnabled: !e.detail })}
            value={!config.emailBrandingEnabled}
            disabled={!brandingEnabled || saving}
          />
        </div>
      </div>

      <Divider noMargin />
      <Layout gap="XS" noPadding>
        <Heading size="XS">Login page</Heading>
        <Body />
      </Layout>
      <div class="login">
        <div class="fields">
          <div class="field">
            <Label size="L">Header</Label>
            <Input
              on:change={e => update({ loginHeading: e.detail || "" })}
              value={config.loginHeading || ""}
              disabled={!brandingEnabled || saving}
            />
          </div>

          <div class="field">
            <Label size="L">Button</Label>
            <Input
              on:change={e => update({ loginButton: e.detail || "" })}
              value={config.loginButton || ""}
              disabled={!brandingEnabled || saving}
            />
          </div>
        </div>
      </div>
      <Divider noMargin />
      <Layout gap="XS" noPadding>
        <Heading size="XS">Application previews</Heading>
        <Body size="S">Customise the meta tags on your app preview</Body>
      </Layout>
      <div class="app-previews">
        <div class="fields">
          <div class="field">
            <Label size="L">Image URL</Label>
            <Input
              on:change={e => update({ metaImageUrl: e.detail || "" })}
              value={config.metaImageUrl}
              disabled={!brandingEnabled || saving}
            />
          </div>
          <div class="field">
            <Label size="L">Title</Label>
            <Input
              on:change={e => update({ metaTitle: e.detail || "" })}
              value={config.metaTitle}
              disabled={!brandingEnabled || saving}
            />
          </div>
          <div class="field">
            <Label size="L">Description</Label>
            <TextArea
              on:change={e => update({ metaDescription: e.detail || "" })}
              value={config.metaDescription}
              disabled={!brandingEnabled || saving}
            />
          </div>
        </div>
      </div>
      <div class="buttons">
        <RouteActions>
          <Button
            on:click={saveConfig}
            cta
            disabled={saving || !updated || !$organisation.loaded}
          >
            Save
          </Button>
        </RouteActions>
      </div>
    </Layout>
  {/if}
</LockedFeature>

<style>
  .buttons {
    display: flex;
    gap: var(--spacing-m);
  }

  .branding,
  .login {
    width: 70%;
    max-width: 70%;
  }
  .fields {
    display: grid;
    grid-gap: var(--spacing-m);
  }
  .field {
    display: grid;
    grid-template-columns: 80px auto;
    grid-gap: var(--spacing-l);
    align-items: center;
  }
</style>
