<script lang="ts">
  import {
    ActionButton,
    Body,
    Button,
    Divider,
    Heading,
    Layout,
    notifications,
    Link,
    FancyForm,
    FancyInput,
  } from "@budibase/bbui"
  import { get } from "svelte/store"
  import { goto as gotoStore } from "@roxi/routify"
  import { auth, organisation, admin, translations } from "@/stores/portal"
  import { resolveTranslationGroup } from "@budibase/shared-core"
  import GoogleButton from "./_components/GoogleButton.svelte"
  import OIDCButton from "./_components/OIDCButton.svelte"
  import { getErrorMessage } from "@/helpers/errors"
  import Logo from "assets/bb-emblem.svg"
  import { onMount } from "svelte"
  import {
    pushNumSessionsInvalidated,
    CookieUtils,
    Constants,
  } from "@budibase/frontend-core"

  const goto = get(gotoStore)

  let loaded = $state(false)
  let form = $state<FancyForm>()
  let username = $state("")
  let password = $state("")
  let usernameError = $state<string | null>(null)
  let passwordError = $state<string | null>(null)

  const company = $derived($organisation.company || "Budibase")
  const translationOverrides = $derived.by(() => {
    if (!$translations.loaded) {
      return {}
    }
    const locale = $translations.config.defaultLocale
    return $translations.config.locales[locale]?.overrides ?? {}
  })
  const loginLabels = $derived(
    resolveTranslationGroup("login", translationOverrides)
  )

  async function login() {
    if (!form?.validate()) {
      return
    }
    try {
      const loginResult = await auth.login(username.trim(), password)
      if ($auth?.user?.forceResetPassword) {
        goto("./reset")
      } else {
        notifications.success("Logged in successfully")
        pushNumSessionsInvalidated(loginResult.invalidatedSessionCount || 0)

        // Check for return URL cookie and redirect there if it exists
        const returnUrl = CookieUtils.getCookie(Constants.Cookies.ReturnUrl)
        if (returnUrl) {
          CookieUtils.removeCookie(Constants.Cookies.ReturnUrl)
          if (returnUrl.startsWith("/builder")) {
            goto(returnUrl)
          } else {
            window.location.assign(returnUrl)
          }
        } else {
          goto("/builder")
        }
      }
    } catch (err) {
      notifications.error(
        loginLabels.passwordIncorrectError ||
          loginLabels.invalidCredentials ||
          getErrorMessage(err) ||
          "Invalid credentials"
      )
    }
  }

  function handleKeydown(evt: KeyboardEvent) {
    if (evt.key === "Enter") login()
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
    loaded = true
  })
</script>

<svelte:window onkeydown={handleKeydown} />
{#if loaded}
  <div class="page-container">
    <div class="content">
      <Layout gap="L" noPadding>
        <Layout justifyItems="center" noPadding>
          {#if loaded}
            <img alt="logo" src={$organisation.logoUrl || Logo} />
          {/if}
          <Heading size="M" textAlign="center">
            {$organisation.loginHeading || "Log in to Budibase"}
          </Heading>
        </Layout>
        <Layout gap="S" noPadding>
          {#if loaded && ($organisation.google || $organisation.oidc)}
            <FancyForm>
              <OIDCButton loginWith={loginLabels.loginWith} samePage />
              <GoogleButton loginWith={loginLabels.loginWith} samePage />
            </FancyForm>
          {/if}
          {#if !$organisation.isSSOEnforced}
            <Divider />
            <FancyForm bind:this={form}>
              <FancyInput
                label={loginLabels.emailLabel}
                bind:value={username}
                validate={value => {
                  usernameError = value ? null : loginLabels.emailError
                  return usernameError
                }}
                error={usernameError}
              />
              <FancyInput
                label={loginLabels.passwordLabel}
                type="password"
                bind:value={password}
                validate={value => {
                  passwordError = value ? null : loginLabels.passwordError
                  return passwordError
                }}
                error={passwordError}
              />
            </FancyForm>
          {/if}
        </Layout>
        {#if !$organisation.isSSOEnforced}
          <Layout gap="XS" noPadding justifyItems="center">
            <Button
              size="L"
              cta
              disabled={!!usernameError || !!passwordError}
              on:click={login}
            >
              {$organisation.loginButton || `Log in to ${company}`}
            </Button>
          </Layout>
          <Layout gap="XS" noPadding justifyItems="center">
            <div class="user-actions">
              <ActionButton size="L" quiet on:click={() => goto("./forgot")}>
                {loginLabels.forgotPassword}
              </ActionButton>
            </div>
          </Layout>
        {/if}

        {#if $admin.cloud}
          <Body size="XS" textAlign="center">
            By using Budibase Cloud
            <br />
            you are agreeing to our
            <Link
              href="https://budibase.com/eula"
              target="_blank"
              secondary={true}
            >
              License Agreement
            </Link>
          </Body>
        {/if}
      </Layout>
    </div>
  </div>
{/if}

<style>
  .user-actions {
    display: flex;
    align-items: center;
  }
  img {
    width: 48px;
  }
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
</style>
