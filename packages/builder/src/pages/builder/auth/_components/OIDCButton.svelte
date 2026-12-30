<script lang="ts">
  import { onMount } from "svelte"
  import { notifications, FancyButton } from "@budibase/bbui"
  import OidcLogo from "assets/oidc-logo.png"
  import Auth0Logo from "assets/auth0-logo.png"
  import MicrosoftLogo from "assets/microsoft-logo.png"
  import OktaLogo from "assets/okta-logo.png"
  import OneLoginLogo from "assets/onelogin-logo.png"

  import { oidc, organisation, auth } from "@/stores/portal"

  interface Props {
    samePage?: boolean
    loginWith?: string
  }

  let { samePage, loginWith = "Log in with" }: Props = $props()

  const preDefinedIcons: Record<string, string> = {
    Oidc: OidcLogo,
    Auth0: Auth0Logo,
    Microsoft: MicrosoftLogo,
    Okta: OktaLogo,
    OneLogin: OneLoginLogo,
  }

  onMount(async () => {
    try {
      await oidc.init()
    } catch (error) {
      notifications.error("Error getting OIDC config")
    }
  })

  const logoSrc = $derived.by(() => {
    const logo = $oidc.logo
    return logo ? (preDefinedIcons[logo] ?? logo) : OidcLogo
  })
</script>

{#if $organisation.oidc}
  <FancyButton
    disabled={false}
    icon={logoSrc}
    on:click={() => {
      const url = `/api/global/auth/${$auth.tenantId}/oidc/configs/${$oidc.uuid}`
      if (samePage) {
        window.location.href = url
      } else {
        window.open(url, "_blank")
      }
    }}
  >
    {`${loginWith} ${$oidc.name || "OIDC"}`}
  </FancyButton>
{/if}
