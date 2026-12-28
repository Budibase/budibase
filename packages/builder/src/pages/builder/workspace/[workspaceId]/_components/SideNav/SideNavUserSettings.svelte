<script lang="ts">
  import { UserAvatar } from "@budibase/frontend-core"
  import { auth } from "@/stores/portal"
  import SideNavLink from "./SideNavLink.svelte"
  import UserDropdown from "@/pages/builder/_components/UserDropdown.svelte"
  import { PopoverAlignment } from "@budibase/bbui"
  import { type User } from "@budibase/types"

  interface Props {
    collapsed?: boolean
  }

  let { collapsed = false }: Props = $props()
  const user = $derived($auth.user)

  const getName = (user?: User) => {
    if (!user) {
      return ""
    }
    if (user.firstName) {
      if (user.lastName) {
        return `${user.firstName} ${user.lastName}`
      } else {
        return `${user.firstName}`
      }
    } else {
      return user.email
    }
  }

  const name = $derived(getName(user))
</script>

{#if user}
  <UserDropdown align={PopoverAlignment.RightOutside}>
    {#snippet children(open)}
      <SideNavLink text={name} {collapsed} forceActive={open}>
        {#snippet customIcon()}
          <UserAvatar size="XS" {user} showTooltip={false} />
        {/snippet}
      </SideNavLink>
    {/snippet}
  </UserDropdown>
{/if}
