<script lang="ts">
  import { FancyButton } from "@budibase/bbui"
  import GoogleLogo from "assets/google-logo.png"
  import { auth, organisation } from "@/stores/portal"

  interface Props {
    samePage?: boolean
    loginWith?: string
  }

  let { samePage, loginWith = "Log in with" }: Props = $props()
</script>

{#if $organisation.google}
  <FancyButton
    disabled={false}
    icon={GoogleLogo}
    on:click={() => {
      const url = `/api/global/auth/${$auth.tenantId}/google`
      if (samePage) {
        window.location.href = url
      } else {
        window.open(url, "_blank")
      }
    }}
  >
    {`${loginWith} Google`}
  </FancyButton>
{/if}
