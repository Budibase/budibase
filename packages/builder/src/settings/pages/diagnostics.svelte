<script lang="ts">
  import { onMount } from "svelte"
  import {
    Layout,
    Body,
    Helpers,
    Divider,
    notifications,
    Icon,
    TextArea,
  } from "@budibase/bbui"
  import { API } from "@/api"

  let diagnosticInfo = $state("")

  onMount(async () => {
    const diagnostics = await API.fetchSystemDebugInfo()
    diagnosticInfo = JSON.stringify(
      {
        browser: {
          language:
            navigator.language ||
            ("userLanguage" in navigator ? navigator.userLanguage : undefined),
          userAgent: navigator.userAgent,
          platform: navigator.platform,
          vendor: navigator.vendor,
        },
        server: diagnostics,
      },
      undefined,
      2
    )
  })

  const copyToClipboard = async () => {
    await Helpers.copyToClipboard(diagnosticInfo)
    notifications.success("Copied")
  }
</script>

{#if diagnosticInfo}
  <Layout noPadding>
    <Layout gap="XS" noPadding>
      <Body size="S">
        Please include this diagnostic information in support requests and
        github issues by clicking the button on the top right to copy to
        clipboard.
      </Body>
      <Divider />
      <Body size="S">
        <section>
          <button
            type="button"
            aria-label="Copy diagnostics"
            onclick={copyToClipboard}
            class="copy-icon"
          >
            <Icon name="copy" size="M" />
          </button>
          <TextArea height="45vh" disabled value={diagnosticInfo} />
        </section>
      </Body>
    </Layout>
  </Layout>
{/if}

<style>
  section {
    position: relative;
  }
  .copy-icon {
    background: transparent;
    border: none;
    padding: 0;
    color: inherit;
    z-index: 1;
    position: absolute;
    top: 10px;
    right: 10px;
    cursor: pointer;
  }
</style>
