<script lang="ts">
  import { redirect } from "@roxi/routify"
  import { auth, admin } from "@/stores/portal"
  import { onMount } from "svelte"
  import { notifications } from "@budibase/bbui"

  $redirect

  onMount(async () => {
    try {
      await auth.validateTenantId()
      await admin.init()
      await auth.checkQueryString()
    } catch (error) {
      notifications.error("Error getting checklist")
    }
    const useAccountPortal = $admin.cloud && !$admin.disableAccountPortal
    const selectOrg =
      $admin.multiTenancy && !$auth.tenantSet && !useAccountPortal
    $redirect(selectOrg ? "./org" : "./login")
  })
</script>
