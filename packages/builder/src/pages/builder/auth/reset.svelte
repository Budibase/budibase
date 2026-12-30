<script lang="ts">
  import {
    type FancyForm,
    Body,
    Button,
    Heading,
    Layout,
    ProgressCircle,
    notifications,
  } from "@budibase/bbui"
  import { goto, params } from "@roxi/routify"
  import { auth, organisation, admin } from "@/stores/portal"
  import { getErrorMessage } from "@/helpers/errors"
  import Logo from "assets/bb-emblem.svg"
  import { PasswordRepeatInput } from "@budibase/frontend-core"
  import { onMount } from "svelte"

  $params

  $goto

  const resetCode = $derived($params["?code"])
  let form = $state<FancyForm>()
  let loaded = $state(false)
  let loading = $state(false)
  let password = $state("")
  let passwordError = $state("")

  async function reset() {
    if (!form?.validate() || passwordError) {
      return
    }
    try {
      loading = true
      if ($auth.user?.forceResetPassword) {
        const email = $auth.user.email
        const tenantId = $auth.user.tenantId
        await auth.updateSelf({
          password,
          forceResetPassword: false,
        })
        if (!$auth.user) {
          // Update self will clear the platform user, so need to login
          await auth.login(email, password, tenantId)
        }
        $goto("/")
      } else {
        await auth.resetPassword(password, resetCode)
        notifications.success("Password reset successfully")
        // send them to login if reset successful
        $goto("./login")
      }
    } catch (err) {
      loading = false
      notifications.error(getErrorMessage(err) || "Unable to reset password")
    }
  }

  onMount(async () => {
    try {
      await auth.getSelf()
      await organisation.init()
    } catch (error) {
      notifications.error("Error getting org config")
    }
    loaded = true
  })

  const handleKeydown = (evt: KeyboardEvent) => {
    if (evt.key === "Enter") {
      reset()
    }
  }
</script>

<svelte:window onkeydown={handleKeydown} />
<div class="page-container">
  <div class="content">
    <Layout gap="S" noPadding>
      {#if loaded}
        <img alt="logo" src={$organisation.logoUrl || Logo} />
      {/if}
      <Layout gap="S" noPadding>
        <Heading size="M">Reset your password</Heading>
        <Body size="M">
          Must contain at least {$admin.passwordPolicy.minLength} characters.
          {$admin.passwordPolicy.regexErrorMessage || ""}
        </Body>
        <PasswordRepeatInput
          bind:passwordForm={form}
          bind:password
          bind:error={passwordError}
          policy={$admin.passwordPolicy}
        />
        <Button secondary cta on:click={reset}>
          {#if loading}
            <ProgressCircle overBackground={true} size="S" />
          {:else}
            Reset
          {/if}
        </Button>
      </Layout>
      <div></div>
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
    width: 48px;
  }
</style>
