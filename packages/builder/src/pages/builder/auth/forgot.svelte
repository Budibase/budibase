<script lang="ts">
  import {
    notifications,
    Button,
    Layout,
    Body,
    Heading,
    Icon,
    FancyForm,
    FancyInput,
  } from "@budibase/bbui"
  import { organisation, auth, translations } from "@/stores/portal"
  import Logo from "assets/bb-emblem.svg"
  import { onMount } from "svelte"
  import { goto } from "@roxi/routify"
  import { resolveTranslationGroup } from "@budibase/shared-core"

  $goto

  let email = $state("")
  let form = $state<FancyForm>()
  let submitted = $state(false)

  const translationOverrides = $derived.by(() => {
    if (!$translations.loaded) {
      return {}
    }
    const locale = $translations.config.defaultLocale
    return $translations.config.locales[locale]?.overrides ?? {}
  })
  const forgotLabels = $derived(
    resolveTranslationGroup("forgotPassword", translationOverrides)
  )

  async function forgot() {
    if (!form?.validate()) {
      return
    }
    submitted = true
    try {
      await auth.forgotPassword(email)
      notifications.success(forgotLabels.success)
    } catch (err) {
      submitted = false
      notifications.error("Unable to send reset password link")
    }
  }

  onMount(async () => {
    try {
      await Promise.all([
        organisation.init(),
        translations.init({ public: true }),
      ])
    } catch (error) {
      notifications.error("Error getting org config")
    }
  })
</script>

<div class="page-container">
  <div class="content">
    <Layout gap="S" noPadding>
      <img alt="logo" src={$organisation.logoUrl || Logo} />
      <span class="heading-wrap">
        <Heading size="M">
          <div class="heading-content">
            <button
              type="button"
              aria-label="Back"
              class="back-chev"
              onclick={() => $goto("../")}
            >
              <Icon name="caret-left" size="XL" />
            </button>
            {forgotLabels.heading}
          </div>
        </Heading>
      </span>
      <Layout gap="XS" noPadding>
        <Body size="M">
          {forgotLabels.description}
        </Body>
      </Layout>

      <Layout gap="S" noPadding>
        <FancyForm bind:this={form}>
          <FancyInput
            label={forgotLabels.emailLabel}
            bind:value={email}
            validate={value => (value ? null : forgotLabels.emailError)}
            disabled={submitted}
          />
        </FancyForm>
      </Layout>
      <div>
        <Button size="L" disabled={!email || submitted} cta on:click={forgot}>
          {forgotLabels.submit}
        </Button>
      </div>
    </Layout>
  </div>
</div>

<style>
  .page-container {
    height: 100vh;
    display: grid;
    place-items: center;
    padding: 40px;
    overflow-y: auto;
  }
  .content {
    width: 100%;
    max-width: 400px;
    min-height: 480px;
  }
  img {
    width: 46px;
  }
  .back-chev {
    background: none;
    border: 0;
    padding: 0;
    color: inherit;
    display: inline-block;
    cursor: pointer;
    margin-left: -5px;
  }
  .heading-content {
    display: flex;
    align-items: center;
    gap: var(--spacing-m);
  }
</style>
