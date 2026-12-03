<script lang="ts">
  import { isActive, redirect, goto } from "@roxi/routify"
  import {
    admin,
    auth,
    licensing,
    navigation,
    workspacesStore,
    organisation,
    groups,
    enrichedApps,
  } from "@/stores/portal"
  import { sdk } from "@budibase/shared-core"
  import { bb } from "@/stores/bb"
  import { onMount } from "svelte"
  import {
    CookieUtils,
    Constants,
    popNumSessionsInvalidated,
    invalidationMessage,
  } from "@budibase/frontend-core"
  import { initialiseBuilderWithTemplateIntent } from "@/helpers/projectTemplateIntent"
  import { PingSource } from "@budibase/types"
  import { API } from "@/api"
  import Branding from "./Branding.svelte"
  import ContextMenu from "@/components/ContextMenu.svelte"
  import CommandPalette from "@/components/commandPalette/CommandPalette.svelte"
  import {
    Modal,
    notifications,
    Layout,
    Heading,
    Body,
    Button,
  } from "@budibase/bbui"
  import SettingsModal from "@/components/settings/SettingsModal.svelte"
  import AccountLockedModal from "@/components/portal/licensing/AccountLockedModal.svelte"
  import { getDefaultWorkspace } from "./defaultWorkspace"

  $isActive
  $redirect

  type NavigationAction =
    | { type: "setReturnUrl"; url: string }
    | { type: "redirect"; path: string }
    | { type: "returnUrl"; url: string }

  let initPromise = $state<Promise<void>>(Promise.resolve())
  let loaded = $state(false)
  let commandPaletteModal = $state<Modal>()
  let accountLockedModal = $state<AccountLockedModal>()
  let hasAuthenticated = $state(false)
  let lastExecutedAction: string | null = null

  let multiTenancyEnabled = $derived($admin.multiTenancy)
  let hasAdminUser = $derived($admin?.checklist?.adminUser?.checked)
  let cloud = $derived($admin?.cloud)
  let user = $derived($auth.user)
  let canCreateApps = $derived(user ? sdk.users.canCreateApps(user) : false)
  let isOwner = $derived($auth.accountPortalAccess && $admin.cloud)
  let useAccountPortal = $derived(cloud && !$admin.disableAccountPortal)
  let isBuilder = $derived(sdk.users.hasBuilderPermissions(user))

  // Re-run initBuilder when user logs in
  $effect(() => {
    const isAuthenticated = !!$auth.user
    if (isAuthenticated && !hasAuthenticated) {
      initPromise = initBuilder()
    }
    hasAuthenticated = isAuthenticated
  })

  let lockAction = $derived(
    $licensing?.errUserLimit || $auth?.user?.lockedBy
      ? accountLockedModal?.show
      : null
  )

  $effect(() => {
    updateBannerVisibility()
  })

  $effect(() => {
    processNavAction(navigationAction)
  })

  navigation.init($redirect)

  const isOnPreLoginPage = () => {
    return $isActive("./auth") || $isActive("./invite") || $isActive("./admin")
  }

  const isOnPortalPage = () => {
    return $isActive("/apps") || $isActive("/requests")
  }

  // Determine if the user is on a trial and show the banner.
  const updateBannerVisibility = () => {
    if (!$auth.user && $licensing.showTrialBanner) {
      licensing.update(store => {
        store.showTrialBanner = false
        return store
      })
    } else if (
      $auth.user &&
      !$licensing.showTrialBanner &&
      $licensing.isTrialPlan &&
      isOwner
    ) {
      licensing.update(store => {
        store.showTrialBanner = true
        return store
      })
    }
  }

  // Handle navigation actions from derived store
  const processNavAction = (action: NavigationAction | null) => {
    // Reset last executed action when there's no action to process
    if (!action) {
      lastExecutedAction = null
      return
    }

    // Prevent executing the same action repeatedly
    const actionKey = JSON.stringify(action)
    if (actionKey === lastExecutedAction) {
      return
    }
    lastExecutedAction = actionKey

    switch (action.type) {
      case "setReturnUrl":
        CookieUtils.setCookie(Constants.Cookies.ReturnUrl, action.url)
        break

      case "redirect":
        if (!$isActive(action.path)) {
          $redirect(action.path)
        }
        break

      case "returnUrl":
        CookieUtils.removeCookie(Constants.Cookies.ReturnUrl)
        if (action.url.startsWith("/builder")) {
          $goto(action.url)
        } else {
          window.location.assign(action.url)
        }
        break
    }
  }

  let navigationAction = $derived.by((): NavigationAction | null => {
    // Only run remaining logic when fully loaded
    if (!loaded || !$admin.loaded || !$auth.loaded) {
      return null
    }

    // Set the return url on logout
    if (
      !$auth.user &&
      !CookieUtils.getCookie(Constants.Cookies.ReturnUrl) &&
      !$auth.postLogout &&
      !isOnPreLoginPage()
    ) {
      return { type: "setReturnUrl", url: window.location.pathname }
    }

    // if tenant is not set go to it
    if (!useAccountPortal && multiTenancyEnabled && !$auth.tenantSet) {
      return { type: "redirect", path: "./auth/org" }
    }

    // Force creation of an admin user if one doesn't exist
    if (!useAccountPortal && !hasAdminUser) {
      return { type: "redirect", path: "./admin" }
    }

    // Redirect to log in at any time if the user isn't authenticated
    if (!$auth.user && !isOnPreLoginPage()) {
      return { type: "redirect", path: "./auth" }
    }

    // Check if password reset required for user
    if ($auth.user?.forceResetPassword) {
      return { type: "redirect", path: "./auth/reset" }
    }

    // Authenticated user navigation
    if ($auth.user) {
      const returnUrl = CookieUtils.getCookie(Constants.Cookies.ReturnUrl)

      // Return to saved URL first - skip onboarding check if user has a return URL
      if (returnUrl) {
        return { type: "returnUrl", url: returnUrl }
      }

      // Review if builder users have workspaces. If not, redirect them to onboarding
      const hasEditableWorkspaces = $enrichedApps.some(app => app.editable)
      if (
        isBuilder &&
        ($workspacesStore.apps.length === 0 || !hasEditableWorkspaces) &&
        !isOnPortalPage() &&
        !$isActive("./onboarding") &&
        !$isActive("./get-started")
      ) {
        return {
          type: "redirect",
          path: canCreateApps ? "./onboarding" : "/apps",
        }
      }

      // Redirect non-builders to apps unless they're already there
      if (!isBuilder && !isOnPortalPage()) {
        return { type: "redirect", path: "/apps" }
      }

      // Default workspace selection for builders
      const isOnWorkspaceRoute =
        $isActive("./workspace/:workspaceId") ||
        $isActive("./workspace/updating/:workspaceId")
      if (
        isBuilder &&
        $workspacesStore.apps.length &&
        !isOnWorkspaceRoute &&
        !isOnPortalPage()
      ) {
        const defaultWorkspace = getDefaultWorkspace(
          $enrichedApps,
          $auth.user.lastVisitedWorkspaceId
        )
        // Only redirect if enriched apps are loaded and app is editable
        if (defaultWorkspace?.devId) {
          return {
            type: "redirect",
            path: `./workspace/${defaultWorkspace.devId}/home`,
          }
        }
      }
    }

    return null
  })

  async function analyticsPing() {
    await API.analyticsPing({ source: PingSource.BUILDER })
  }

  async function initBuilder() {
    loaded = false
    try {
      await auth.getSelf()
      await admin.init()

      if ($admin.maintenance.length > 0) {
        $redirect("./maintenance")
        return
      }
      if ($auth.user) {
        // We need to load apps to know if we need to show onboarding fullscreen
        await Promise.all([
          licensing.init(),
          workspacesStore.load(),
          organisation.init(),
          groups.init(),
        ])

        await auth.getInitInfo()

        if (lockAction) {
          lockAction()
        }
      }

      // Validate tenant if in a multi-tenant env
      if (multiTenancyEnabled) {
        await auth.validateTenantId()
      }
    } catch (error) {
      // Don't show a notification here, as we might 403 initially due to not
      // being logged in. API error handler will clear user if session was destroyed.
      console.error("Error during builder initialization:", error)
      // Rethrow to trigger catch block in template
      throw error
    }

    loaded = true

    const invalidated = popNumSessionsInvalidated()
    if (invalidated > 0) {
      notifications.send(invalidationMessage(invalidated), {
        type: "info",
        icon: "info",
        dismissTimeout: 5000,
      })
    }
    try {
      await analyticsPing()
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      console.error("Analytics ping failed", message)
    }
  }

  // Event handler for the command palette
  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key === "k" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault()
      commandPaletteModal?.toggle()
    }
  }

  const handleSharePointConnectionRedirect = () => {
    const currentUrl = new URL(window.location.href)
    const microsoftConnected =
      currentUrl.searchParams.get("microsoft_connected") === "1"
    const microsoftConnectionReused =
      currentUrl.searchParams.get("microsoft_connection_reused") === "1"
    if (!microsoftConnected) {
      return
    }

    currentUrl.searchParams.delete("microsoft_connected")
    currentUrl.searchParams.delete("microsoft_connection_reused")
    const query = currentUrl.searchParams.toString()
    const path = query ? `${currentUrl.pathname}?${query}` : currentUrl.pathname
    window.history.replaceState({}, "", path)
    if (microsoftConnectionReused) {
      notifications.warning(
        "SharePoint connection already existed. Reused existing connection."
      )
    } else {
      notifications.success("SharePoint connected")
    }
    bb.settings("/connections/apis")
  }

  const initialiseBuilder = () =>
    initialiseBuilderWithTemplateIntent({ initialise: initBuilder })

  onMount(() => {
    handleSharePointConnectionRedirect()
    initPromise = initialiseBuilder()
    hasAuthenticated = !!$auth.user
  })
</script>

<AccountLockedModal
  bind:this={accountLockedModal}
  lockedBy={$auth.user?.lockedBy}
  deactivationScheduledAt={$auth.user?.deactivationScheduledAt}
  appId={$enrichedApps.find(app => app.editable)?.devId}
  {isOwner}
  onConfirm={() =>
    isOwner ? licensing.goToUpgradePage() : licensing.goToPricingPage()}
/>

<!-- Global settings modal -->
<SettingsModal on:hide={() => bb.hideSettings()} />

<!-- Portal branding overrides -->
<Branding />
<ContextMenu />

<svelte:window onkeydown={handleKeyDown} />
<Modal bind:this={commandPaletteModal} zIndex={999999}>
  <CommandPalette />
</Modal>

{#await initPromise}
  <div class="loading"></div>
{:then _}
  {#if loaded || $admin.maintenance.length}
    <div class="content">
      <slot />
    </div>
  {/if}
{:catch error}
  <div class="init page-error">
    <Layout gap={"S"} alignContent={"center"} justifyItems={"center"}>
      <Heading size={"L"}>Oops...</Heading>
      <Body size={"S"}>There was a problem initialising the builder</Body>
      {#if error?.message}
        <div class="error-message">
          {error.message}
        </div>
      {/if}
      <Button
        secondary
        on:click={() => {
          initPromise = initialiseBuilder()
        }}
      >
        Try again
      </Button>
    </Layout>
  </div>
{/await}

<style>
  .init.page-error,
  .init.page-error :global(.container) {
    height: 100vh;
    display: flex;
    align-items: center;
    justify-content: center;
    flex-direction: column;
  }
  .error-message {
    padding: var(--spacing-m);
    border-radius: 4px;
    background-color: var(--spectrum-global-color-gray-50);
    font-family: monospace;
    font-size: 12px;
    max-width: 90%;
    word-break: break-all;
  }
  .loading {
    min-height: 100vh;
    height: 100%;
    width: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .content {
    display: flex;
    flex-direction: column;
    flex: 1 1 auto;
    height: 100%;
    overflow: hidden;
  }
</style>
