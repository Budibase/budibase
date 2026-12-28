<script lang="ts">
  import { onMount } from "svelte"
  import {
    Layout,
    Heading,
    Body,
    Divider,
    notifications,
    Label,
    Link,
  } from "@budibase/bbui"
  import { API } from "@/api"

  interface Release {
    tag_name: string
    published_at?: string | null
  }

  let version = $state<string>()
  let loaded = $state(false)
  let release = $state<Release>()
  const published = $derived.by(() => {
    if (!release?.published_at) return
    const date = new Date(release.published_at)
    return Number.isNaN(date.getTime()) ? undefined : date
  })

  async function getVersion() {
    try {
      version = await API.getBudibaseVersion()
    } catch (error) {
      notifications.error("Error getting Budibase version")
    }
  }

  async function getLatestVersion() {
    try {
      //Check github API for the latest release
      const githubCheck = await fetch(
        "https://api.github.com/repos/Budibase/budibase/releases/latest"
      )
      if (!githubCheck.ok) throw new Error(githubCheck.statusText)
      release = await githubCheck.json()
    } catch (error) {
      notifications.error("Error getting the latest Budibase version")
    }
  }

  onMount(async () => {
    await getVersion()
    await getLatestVersion()
    loaded = true
  })
</script>

<Layout noPadding>
  {#if loaded}
    <Layout noPadding gap="S">
      <Label size="L">Current version</Label>
      <Heading size="XS">
        {version || "-"}
      </Heading>
      <Divider noMargin />
      <Label size="L">Latest version</Label>
      <Heading size="XS">
        {release?.tag_name || "-"}
      </Heading>
      {#if published}
        <Label size="L"
          >This version was released on {published.toLocaleDateString()} at {published.toLocaleTimeString()}</Label
        >
      {/if}
    </Layout>
    <Divider noMargin />
    <Layout noPadding gap="XS">
      <Heading size="XS">Updating Budibase</Heading>
      <Body size="S"
        >To update your self-host installation, follow the docs found <Link
          size="L"
          href="https://docs.budibase.com/docs/updating-budibase">here.</Link
        ></Body
      >
    </Layout>
  {/if}
</Layout>
