<script>
  import { createEventDispatcher } from "svelte"
  import active from "svelte-spa-router/active"
  import { Icon, AbsTooltip, TooltipPosition } from "@budibase/bbui"
  import { builderStore } from "@/stores"
  import { screenStore } from "@/stores/screens"

  export let type
  export let url
  export let text
  export let subLinks
  export let icon
  export let internalLink
  export let customStyles
  export let leftNav = false
  export let mobile = false
  export let navStateStore
  export let collapsed = false

  const dispatch = createEventDispatcher()

  let renderKey
  const iconColor = "var(--navLinkIconColor, var(--navTextColor))"

  $: isBuilderActive = testUrl => {
    return (
      $builderStore.inBuilder &&
      testUrl &&
      testUrl === $screenStore.activeScreen?.routing?.route
    )
  }
  $: builderActive = isBuilderActive(url)
  $: containsActiveLink = (subLinks || []).some(x => isBuilderActive(x.url))
  $: expanded = !!$navStateStore[text] || containsActiveLink
  $: renderLeftNav = leftNav || mobile
  $: caret = !renderLeftNav || expanded ? "caret-down" : "caret-right"
  $: collapsedText = getShortText(text)

  const getShortText = text => {
    if (!text) {
      return ""
    }

    const words = text.trim().split(/\s+/)
    if (words.length === 1) {
      return words[0].charAt(0).toUpperCase()
    } else {
      return words
        .slice(0, 2)
        .map(word => word.charAt(0).toUpperCase())
        .join("")
    }
  }

  const onClickLink = () => {
    dispatch("clickLink")
    renderKey = Math.random()
  }

  const onClickDropdown = () => {
    if (!renderLeftNav) {
      return
    }
    navStateStore.update(state => ({
      ...state,
      [text]: !state[text],
    }))
  }
</script>

{#if !type || type === "link"}
  <div class="link">
    {#if internalLink}
      <!--
        It's stupid that we have to add class:active={false} here, but if we don't
        then svelte will strip out the CSS selector and active links won't be
        styled
      -->
      <a
        href="#{url}"
        on:click={onClickLink}
        use:active={url}
        class:builderActive
        class:collapsed
        style={customStyles}
      >
        {#if collapsed}
          <AbsTooltip {text} position={TooltipPosition.Right}>
            <span class="nav-item-letter">
              {#if icon}
                <Icon name={icon} color={iconColor} size="XS" />
              {:else}
                {collapsedText}
              {/if}
            </span>
          </AbsTooltip>
        {:else}
          {#if icon}
            <Icon name={icon} color={iconColor} size="S" />
          {/if}
          {text}
        {/if}
      </a>
    {:else}
      <a href={url} on:click={onClickLink} class:collapsed>
        {#if collapsed}
          <AbsTooltip {text} position={TooltipPosition.Right}>
            <span class="nav-item-letter">
              {#if icon}
                <Icon name={icon} color={iconColor} size="L" />
              {:else}
                {collapsedText}
              {/if}
            </span>
          </AbsTooltip>
        {:else}
          {#if icon}
            <Icon name={icon} color={iconColor} size="S" />
          {/if}
          {text}
        {/if}
      </a>
    {/if}
  </div>
{:else}
  {#key renderKey}
    <div class="dropdown" class:left={renderLeftNav} class:expanded>
      <!-- svelte-ignore a11y-no-static-element-interactions -->
      <!-- svelte-ignore a11y-click-events-have-key-events -->
      <div class="text" class:collapsed on:click={onClickDropdown}>
        {#if collapsed}
          <AbsTooltip {text} position={TooltipPosition.Right}>
            {#if icon}
              <Icon name={icon} color={iconColor} size="S" />
            {:else}
              <span class="nav-item-letter">{collapsedText}</span>
            {/if}
          </AbsTooltip>
        {:else}
          {#if icon}
            <Icon name={icon} color={iconColor} size="S" />
          {/if}
          {#if url && internalLink}
            <a
              class="parent-link"
              href="#{url}"
              on:click|stopPropagation={onClickLink}
              use:active={url}
              class:builderActive>{text}</a
            >
          {:else if url}
            <a
              class="parent-link"
              href={url}
              on:click|stopPropagation={onClickLink}>{text}</a
            >
          {:else}
            <span>{text}</span>
          {/if}
          <Icon name={caret} color={iconColor} size="S" />
        {/if}
      </div>
      <div class="sublinks-wrapper">
        <div class="sublinks">
          {#each subLinks || [] as subLink}
            {#if subLink.internalLink}
              <a
                href="#{subLink.url}"
                on:click={onClickLink}
                use:active={subLink.url}
                class:active={false}
                class:builderActive={isBuilderActive(subLink.url)}
                class="sublink"
              >
                {subLink.text}
              </a>
            {:else}
              <a href={subLink.url} on:click={onClickLink}>
                {subLink.text}
              </a>
            {/if}
          {/each}
        </div>
      </div>
    </div>
  {/key}
{/if}

<style>
  /* Generic styles */
  a,
  .dropdown .text {
    padding: 4px 8px;
    border-radius: 4px;
    display: flex;
    flex-direction: row;
    justify-content: flex-start;
    align-items: center;
    gap: var(--spacing-s);
  }
  .dropdown .text a.parent-link {
    margin: -4px -8px;
  }
  .dropdown .text:has(a.parent-link:global(.active)),
  .dropdown .text:has(a.parent-link.builderActive) {
    background: var(--navLinkActiveBackground, rgba(0, 0, 0, 0.15));
    color: var(--navLinkActiveTextColor, var(--navTextColor));
    --navLinkIconColor: var(
      --navLinkActiveIconColor,
      var(--navLinkActiveTextColor, var(--navTextColor))
    );
  }
  .dropdown .text:has(a.parent-link:hover) a.parent-link,
  .dropdown .text:has(a.parent-link:global(.active)) a.parent-link,
  .dropdown .text:has(a.parent-link.builderActive) a.parent-link {
    background: transparent;
  }
  a,
  .text span {
    opacity: 0.75;
    color: var(--navTextColor);
    font-size: var(--spectrum-global-dimension-font-size-150);
    transition:
      opacity 130ms ease-out,
      color 130ms ease-out,
      background-color 130ms ease-out;
    user-select: none;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  a.active:not(.sublink),
  a.builderActive:not(.sublink),
  .dropdown.left a.sublink.active,
  .dropdown.left a.sublink.builderActive {
    background: var(--navLinkActiveBackground, rgba(0, 0, 0, 0.15));
    color: var(--navLinkActiveTextColor, var(--navTextColor));
    --navLinkIconColor: var(
      --navLinkActiveIconColor,
      var(--navLinkActiveTextColor, var(--navTextColor))
    );
    opacity: 1;
  }
  .dropdown:not(.left) a.sublink.active,
  .dropdown:not(.left) a.sublink.builderActive {
    background: var(--navLinkActiveBackground, rgba(0, 0, 0, 0.15));
    color: var(--navLinkActiveTextColor, var(--spectrum-alias-text-color));
    --navLinkIconColor: var(
      --navLinkActiveIconColor,
      var(--navLinkActiveTextColor, var(--spectrum-alias-text-color))
    );
    opacity: 1;
  }
  a:hover,
  .text:hover,
  .text:hover span {
    cursor: pointer;
    color: var(--navLinkHoverTextColor, var(--navTextColor));
    --navLinkIconColor: var(
      --navLinkHoverIconColor,
      var(--navLinkHoverTextColor, var(--navTextColor))
    );
    opacity: 1;
  }
  a:hover,
  .text:hover {
    background-color: var(--navLinkHoverBackground, transparent);
  }
  a:hover.collapsed,
  .text:hover.collapsed {
    background-color: var(--navLinkHoverBackground, rgba(255, 255, 255, 0.25));
  }

  .nav-item-letter {
    font-weight: 600;
    font-size: var(--spectrum-global-dimension-font-size-100);
    color: var(--navTextColor);
    display: flex;
    align-items: center;
    justify-content: center;
    width: 24px;
    height: 24px;
    border-radius: 4px;
  }

  /* Top dropdowns */
  .dropdown {
    position: relative;
  }

  .sublinks-wrapper {
    position: absolute;
    top: 100%;
    display: none;
    padding-top: var(--spacing-s);
  }
  .dropdown:hover .sublinks-wrapper {
    display: block;
  }
  .sublinks {
    display: flex;
    flex-direction: column;
    justify-content: stretch;
    align-items: flex-start;
    background: var(--spectrum-global-color-gray-50);
    border-radius: 6px;
    border: 1px solid var(--spectrum-global-color-gray-300);
    min-width: 150px;
    max-width: 250px;
    padding: 10px 0;
    overflow: hidden;
  }
  .sublinks a {
    padding: 6px var(--spacing-l);
    font-weight: 400;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    width: 100%;
  }

  /* Use normal theme colors for links when using a top nav */
  .dropdown:not(.left) .sublinks a {
    color: var(--spectrum-alias-text-color);
  }

  /* Left dropdowns */
  .dropdown.left .sublinks-wrapper {
    display: none;
  }
  .dropdown.left,
  .dropdown.left.expanded .sublinks-wrapper,
  .dropdown.dropdown.left.expanded .sublinks {
    display: contents;
  }
</style>
