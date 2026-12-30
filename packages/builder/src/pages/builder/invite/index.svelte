<script lang="ts">
  import {
    Layout,
    Heading,
    Body,
    Button,
    notifications,
    FancyForm,
    FancyInput,
  } from "@budibase/bbui"
  import { BUILDER_URLS, validatePasswordPolicy } from "@budibase/shared-core"
  import { get } from "svelte/store"
  import { goto as gotoStore, params } from "@roxi/routify"
  import { users, organisation, auth, admin } from "@/stores/portal"
  import { getErrorMessage } from "@/helpers/errors"
  import Logo from "assets/bb-emblem.svg"
  import { onMount } from "svelte"
  import { passwordsMatch } from "../auth/_components/utils"

  $params

  const goto = get(gotoStore)

  const getQueryParam = (key: string) => {
    return new URLSearchParams(window.location.search).get(key) || undefined
  }
  const inviteCode = $derived($params["?code"] || getQueryParam("code"))
  const inviteTenantId = $derived(
    $params["?tenantId"] || getQueryParam("tenantId") || $auth.tenantId
  )
  let form = $state<FancyForm>()
  let email = $state("")
  let firstName = $state("")
  let lastName = $state("")
  let password = $state("")
  let confirmationPassword = $state("")
  let onboarding = $state(false)
  let loaded = $state(false)
  let firstNameError = $state<string | null>(null)
  let passwordError = $state<string | null>(null)
  let confirmationError = $state<string | null>(null)

  const company = $derived($organisation.company || "Budibase")

  const validateConfirmation = () => {
    confirmationError =
      password && !passwordsMatch(password, confirmationPassword)
        ? "Passwords must match"
        : null
    return confirmationError
  }

  const validatePassword = () => {
    if (confirmationPassword) validateConfirmation()
    if (!password) {
      passwordError = "Please enter a password"
    } else {
      const result = validatePasswordPolicy({
        password,
        policy: $admin.passwordPolicy,
      })
      passwordError = result.valid ? null : result.error
    }
    return passwordError
  }

  async function acceptInvite() {
    if (onboarding || !form?.validate()) {
      return
    }
    onboarding = true
    try {
      const user = await users.acceptInvite({
        inviteCode,
        password,
        firstName,
        lastName,
        tenantId: inviteTenantId,
      })
      notifications.success("Invitation accepted successfully")
      auth.setOrg(user.tenantId)
      await login()
    } catch (error) {
      notifications.error(
        getErrorMessage(error) || "Unable to accept invitation"
      )
      onboarding = false
    }
  }

  async function getInvite() {
    try {
      const invite = await users.fetchInvite(inviteCode, inviteTenantId)
      if (invite?.email) {
        email = invite.email
      }
      if ($organisation.isSSOEnforced) {
        // auto accept invite and redirect to login
        await users.acceptInvite({ inviteCode, tenantId: inviteTenantId })
        goto("../auth")
      }
    } catch (error) {
      notifications.error(getErrorMessage(error) || "Unable to load invitation")
    }
  }

  async function login() {
    try {
      await auth.login(email.trim(), password.trim())
      notifications.success("Logged in successfully")
      goto(BUILDER_URLS.WORKSPACES)
    } catch (err) {
      notifications.error(getErrorMessage(err) || "Something went wrong")
    }
  }

  onMount(async () => {
    try {
      await auth.checkQueryString()
      await organisation.init()
      await getInvite()
      loaded = true
    } catch (error) {
      notifications.error("Error getting invite config")
    }
  })

  const handleKeydown = (evt: KeyboardEvent) => {
    if (evt.key === "Enter") {
      acceptInvite()
    }
  }
</script>

<svelte:window onkeydown={handleKeydown} />
{#if loaded}
  <div class="page-container">
    <div class="content">
      <Layout gap="M" noPadding>
        <img alt="logo" src={$organisation.logoUrl || Logo} />
        <Layout gap="XS" noPadding>
          <Heading size="M">Join {company}</Heading>
          <Body size="M">Create your account to access your budibase apps!</Body
          >
        </Layout>

        <Layout gap="S" noPadding>
          <FancyForm bind:this={form}>
            <FancyInput label="Email" value={email} disabled={true} />
            <FancyInput
              label="First name"
              bind:value={firstName}
              validate={value => {
                firstNameError = value ? null : "Please enter your first name"
                return firstNameError
              }}
              error={firstNameError}
              disabled={onboarding}
            />
            <FancyInput
              label="Last name (optional)"
              bind:value={lastName}
              disabled={onboarding}
            />
            {#if !$organisation.isSSOEnforced}
              <FancyInput
                label="Password"
                bind:value={password}
                type="password"
                validateOn="blur"
                validate={validatePassword}
                error={passwordError}
                disabled={onboarding}
              />
              <FancyInput
                label="Repeat password"
                bind:value={confirmationPassword}
                type="password"
                validate={validateConfirmation}
                error={confirmationError}
                disabled={onboarding}
              />
            {/if}
          </FancyForm>
        </Layout>
        <div>
          <Button
            size="L"
            disabled={!!firstNameError ||
              !!passwordError ||
              !!confirmationError ||
              onboarding}
            cta
            on:click={acceptInvite}
          >
            Create account
          </Button>
        </div>
      </Layout>
    </div>
  </div>
{/if}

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
    width: 40px;
  }
</style>
