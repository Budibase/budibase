<script lang="ts">
  import { Divider, Layout, StatusLight } from "@budibase/bbui"
  import { bb } from "@/stores/bb"
  import NewPill from "@/components/common/NewPill.svelte"
  import SubtreeCrumbs from "./components/SubtreeCrumbs.svelte"
  import RouteCrumbs from "./components/RouteCrumbs.svelte"
  import { resolveTitle } from "./routeHelpers"

  const matched = $derived($bb.settings.route)
  const route = $derived(matched?.entry)
  const locked = $derived($bb.settings.locked)
  const hardLocked = $derived(locked === "self")
  const subtreeStack = $derived($bb.settings.subtreeStack)

  const handleSectionClick = () => {
    if (route?.crumbs?.length) {
      const firstCrumb = route.crumbs[0]
      if (firstCrumb?.path) {
        bb.settings(firstCrumb.path)
      }
    }
  }
</script>

<div class="route-header">
  {#if route?.nav?.length}
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class="section-header"
      onclick={hardLocked ? undefined : handleSectionClick}
    >
      {route?.section || ""}
    </div>
    <Divider noMargin size={"S"} />
    <div class="page-heading">
      <div class="nav">
        {#each route?.nav as nav}
          <!-- svelte-ignore a11y_click_events_have_key_events -->
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <div
            class="nav-tab"
            class:match={nav.path === route.path}
            class:error={nav.error?.()}
            onclick={hardLocked ? undefined : () => bb.settings(nav.path)}
          >
            {resolveTitle(nav.title, nav.path)}
            {#if nav.error?.()}
              <span class="indicator">
                <StatusLight
                  color={"var(--spectrum-global-color-static-red-600)"}
                  size="M"
                />
              </span>
            {:else if nav.new}
              <NewPill />
            {/if}
          </div>
        {/each}
      </div>
      <!-- Registered on the page itself -->
      <div class="page-actions"></div>
    </div>
  {:else}
    <Layout paddingX="L" paddingY="L">
      <div class="page-heading">
        <div class="crumbs">
          {#if locked === "subtree"}
            <SubtreeCrumbs stack={subtreeStack || []} currentRoute={matched} />
          {:else}
            <RouteCrumbs {matched} {locked} />
          {/if}
        </div>
        <!-- Registered on the page itself -->
        <div class="page-actions no-padding"></div>
      </div>
    </Layout>
  {/if}
  <Divider size={"S"} noMargin />
</div>

<style>
  .route-header .section-header,
  .route-header .page-heading .nav,
  .route-header :global(.container) {
    padding-left: calc(var(--spacing-xl) * 2);
  }
  .route-header .section-header,
  .route-header .page-heading .page-actions,
  .route-header :global(.container) {
    padding-right: calc(var(--spacing-xl) * 2);
  }

  .route-header :global(hr) {
    background-color: var(--spectrum-global-color-gray-300);
  }
  .route-header {
    display: flex;
    flex-direction: column;
  }
  .section-header {
    font-size: 16px;
    font-weight: 600;
    padding: var(--spacing-l);
  }
  .nav-tab {
    position: relative;
    display: flex;
    cursor: pointer;
    align-items: center;
    gap: var(--spacing-s);
    font-weight: 500;
    color: var(--spectrum-global-color-gray-700);
    font-size: 14px;
  }

  .nav-tab.error .indicator {
    position: absolute;
    right: -12px;
    top: -5px;
  }

  .nav-tab:hover {
    color: var(--spectrum-global-color-gray-900);
    cursor: default;
  }
  .match {
    color: var(--spectrum-global-color-gray-900);
  }
  .nav {
    display: flex;
    gap: var(--spacing-l);
    padding: var(--spacing-l);
    flex: 1;
  }
  .page-heading,
  .section-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
  }
  .page-actions {
    padding-right: var(--spacing-l);
  }
  .route-header .page-heading .page-actions.no-padding {
    padding-right: 0px;
  }
  .crumbs {
    flex: 1;
  }
  .section-header,
  .page-heading {
    min-height: 32px;
  }
  .page-heading .crumbs :global(.crumb) {
    color: var(--spectrum-global-color-gray-800);
  }
</style>
