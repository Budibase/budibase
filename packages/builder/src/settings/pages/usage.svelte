<script lang="ts">
  import { onMount } from "svelte"
  import {
    Feature,
    MonthlyQuotaName,
    type StaticQuotaName,
    PlanType,
  } from "@budibase/types"
  import { sdk, helpers } from "@budibase/shared-core"
  import { getErrorMessage } from "@/helpers/errors"
  import {
    Body,
    Heading,
    Layout,
    notifications,
    Detail,
    Link,
    TooltipWrapper,
    Button,
  } from "@budibase/bbui"
  import { admin } from "@/stores/portal/admin"
  import { auth } from "@/stores/portal/auth"
  import { licensing } from "@/stores/portal/licensing"
  import { Usage } from "@/components/usage"
  import { PlanModel } from "@/constants"
  import { getFormattedPlanName } from "@/helpers/planTitle"

  let loaded = $state(false)
  const { accountPortalUpgradeUrl, accountPortalBillingUrl } = helpers
  const upgradeUrl = $derived(accountPortalUpgradeUrl($admin.accountPortalUrl))
  const manageUrl = $derived(accountPortalBillingUrl($admin.accountPortalUrl))

  const WARN_USAGE = ["Queries", "Automations", "Rows", "Users"]
  const excludedQuotas = new Set([
    "Day Passes",
    Feature.AI_CUSTOM_CONFIGS,
    "Queries",
    "Automations",
  ])
  const excludeQuota = (name: string) =>
    excludedQuotas.has(name) ||
    (name === "Creators" && license?.plan.model === PlanModel.PER_USER)

  const license = $derived($auth.user?.license)
  const usesInvoicing = $derived(license?.plan.usesInvoicing)
  const accountPortalAccess = $derived($auth.user?.accountPortalAccess)
  const canManagePlan = $derived(
    $admin.cloud ? accountPortalAccess : sdk.users.isAdmin($auth.user)
  )
  const showButton = $derived(!usesInvoicing && accountPortalAccess)

  const quotaUsage = $derived($licensing.quotaUsage)
  const quotaReset = $derived(
    quotaUsage?.quotaReset && new Date(quotaUsage.quotaReset)
  )
  const daysRemainingInMonth = $derived(
    quotaReset && ((quotaReset.getTime() - Date.now()) / 86400000).toFixed(0)
  )

  const monthlyUsage = $derived.by(() => {
    if (!license || !quotaUsage?.monthly) return []
    const entries = []
    for (const [key, quota] of Object.entries(license.quotas.usage.monthly)) {
      if (excludeQuota(quota.name) || quota.value === 0) continue
      const used = quotaUsage.monthly.current[key as MonthlyQuotaName] ?? 0
      const isAICredits = key === MonthlyQuotaName.BUDIBASE_AI_CREDITS
      entries.push({
        name: quota.name,
        used: isAICredits ? Math.floor(used / 1000) : used,
        total: isAICredits ? Math.floor(quota.value / 1000) : quota.value,
        quotaKey: key,
        breakdown:
          key === MonthlyQuotaName.ACTIONS ? $licensing.actionsBreakdown : null,
      })
    }
    return entries.sort((a, b) => a.name.localeCompare(b.name))
  })

  const staticUsage = $derived.by(() => {
    if (!license || !quotaUsage) return []
    const entries = []
    for (const [key, quota] of Object.entries(license.quotas.usage.static)) {
      if (excludeQuota(quota.name) || quota.value === 0) continue
      entries.push({
        name: quota.name === "Apps" ? "Workspaces" : quota.name,
        used: quotaUsage.usageQuota[key as StaticQuotaName] ?? 0,
        total: quota.value,
      })
    }
    return entries.sort((a, b) => a.name.localeCompare(b.name))
  })

  const goToAccountPortal = () => {
    if (license?.plan.type === PlanType.FREE) {
      window.location.href = upgradeUrl
    } else {
      window.location.href = manageUrl
    }
  }

  const primaryActionText = $derived.by(() => {
    if (
      license &&
      [
        PlanType.FREE,
        PlanType.PREMIUM_PLUS_TRIAL,
        PlanType.ENTERPRISE_BASIC_TRIAL,
      ].includes(license.plan.type)
    )
      return "Upgrade"
    return license?.billing?.subscription?.cancelAt ? "Renew" : "Manage"
  })

  onMount(async () => {
    try {
      await licensing.init()
    } catch (e) {
      console.error(e)
      notifications.error(getErrorMessage(e))
    } finally {
      loaded = true
    }
  })
</script>

{#if loaded && license}
  <Layout noPadding>
    <div class="usage-heading">
      <div>
        <div class="usage-title">
          <Detail size="S">YOUR CURRENT PLAN</Detail>
        </div>
        <Heading size="S">{getFormattedPlanName(license.plan.type)}</Heading>
      </div>
      {#if showButton}
        <div>
          <Button on:click={goToAccountPortal}>{primaryActionText}</Button>
        </div>
      {/if}
    </div>

    {#if canManagePlan}
      <Body size="S">
        To upgrade your plan and usage limits visit your
        <Link size="L" on:click={goToAccountPortal}>account</Link>.
      </Body>
    {:else}
      <Body>Contact your account holder to upgrade your plan.</Body>
    {/if}

    <div class="content">
      <div class="column">
        <Layout noPadding>
          <div class="monthly-section">
            <Layout gap="XS" noPadding>
              <Heading size="XS">Monthly limits</Heading>
              {#if quotaReset}
                <div class="detail monthly-reset">
                  <TooltipWrapper tooltip={quotaReset.toString()}>
                    <Detail size="M">
                      Resets in {daysRemainingInMonth} days
                    </Detail>
                  </TooltipWrapper>
                </div>
              {/if}
            </Layout>
            <Layout noPadding gap="M">
              {#each monthlyUsage as usage}
                <Usage
                  {usage}
                  warnWhenFull={WARN_USAGE.includes(usage.name)}
                  breakdown={usage.breakdown}
                  showPurchaseCreditsLink={usage.quotaKey ===
                    MonthlyQuotaName.BUDIBASE_AI_CREDITS &&
                    $admin.cloud &&
                    accountPortalAccess &&
                    !usesInvoicing &&
                    !$licensing.isTrialPlan &&
                    !!license?.billing?.subscription}
                />
              {/each}
            </Layout>
          </div>
          <Heading size="XS">Static limits</Heading>

          {#each staticUsage as usage}
            <div class="usage">
              <Usage {usage} warnWhenFull={WARN_USAGE.includes(usage.name)} />
            </div>
          {/each}
        </Layout>
      </div>
    </div>
  </Layout>
{/if}

<style>
  .usage-heading {
    display: flex;
    width: 70%;
    justify-content: space-between;
    align-items: center;
  }
  .content {
    display: flex;
    flex-direction: row;
    justify-content: flex-start;
    align-items: flex-start;
    gap: 40px;
    flex-wrap: wrap;
    max-width: 70%;
  }
  .column {
    flex: 1 1 0;
  }
  .detail :global(.spectrum-Detail) {
    color: var(--spectrum-global-color-gray-700);
    margin-bottom: 5px;
  }
  .detail :global(.icon) {
    margin-bottom: 0;
  }
  .monthly-reset {
    margin-bottom: var(--spacing-xl);
  }
  .monthly-section {
    margin-bottom: var(--spacing-xl);
  }

  .usage-title :global(.spectrum-Detail) {
    color: var(
      --spectrum-sidenav-heading-text-color,
      var(--spectrum-global-color-gray-700)
    );
    display: inline-block;
    padding-bottom: var(--spacing-s);
  }
</style>
