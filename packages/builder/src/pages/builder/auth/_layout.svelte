<script lang="ts">
  import type { Snippet } from "svelte"
  import { auth, admin } from "@/stores/portal"
  import { redirect } from "@roxi/routify"
  import { CookieUtils } from "@budibase/frontend-core"

  let { children }: { children?: Snippet } = $props()

  $redirect

  // Redirect only on entry so login can honour the return URL.
  if ($auth.user && !$auth.user.forceResetPassword) {
    $redirect("../")
  }

  // Redirect to account portal for authentication in cloud environments
  if (
    !$auth.user &&
    $admin.cloud &&
    !$admin.disableAccountPortal &&
    $admin.accountPortalUrl &&
    !$admin?.checklist?.sso?.checked
  ) {
    window.location.href = $admin.accountPortalUrl
  }

  if ($admin?.cloud && $admin?.checklist?.branding) {
    const url = new URL(window.location.href)
    const hostname = url.hostname
    const parts = hostname.split(".")
    const newTenantId = parts[0]
    const domain = parts.slice(-2).join(".")

    const existingTenantId = CookieUtils.getCookie("tenantId")

    if (!existingTenantId || existingTenantId !== newTenantId) {
      CookieUtils.setCookie("tenantId", newTenantId, domain)
    }
  }
</script>

{#if !$auth.user || $auth.user.forceResetPassword}
  {@render children?.()}
{/if}
