<script lang="ts">
  import {
    ModalContent,
    Label,
    Input,
    Select,
    Dropzone,
    Body,
    notifications,
  } from "@budibase/bbui"
  import KeyValueBuilder from "@/components/integration/KeyValueBuilder.svelte"
  import { plugins } from "@/stores/portal"
  import { PluginSource } from "@budibase/types"
  import { errorField } from "../errors"

  interface SourceField {
    name: string
    optional?: boolean
  }

  // Listed explicitly, because the enum's own order differs
  const sources = [
    PluginSource.URL,
    PluginSource.NPM,
    PluginSource.GITHUB,
    PluginSource.FILE,
  ]

  const authOptions: Record<PluginSource, SourceField[]> = {
    [PluginSource.URL]: [{ name: "URL" }, { name: "Headers", optional: true }],
    [PluginSource.NPM]: [{ name: "URL" }],
    [PluginSource.GITHUB]: [
      { name: "URL" },
      { name: "Github Token", optional: true },
    ],
    [PluginSource.FILE]: [{ name: "File Upload" }],
  }

  let file = $state<File | null>()
  let source = $state<PluginSource>(PluginSource.GITHUB)
  // The URL and Github Token fields, kept when the source changes
  let textValues = $state<Record<string, string | null | undefined>>({})
  let headers = $state<Record<string, unknown>>()

  const validation = $derived(
    source === PluginSource.FILE ? file : textValues["URL"]
  )

  function infoMessage(optionName: PluginSource) {
    switch (optionName) {
      case PluginSource.URL:
        return "Please specify a URL which directs to a built plugin TAR archive. You can provide headers if authentication is required."
      case PluginSource.NPM:
        return "Please specify the URL to a public NPM package which contains the built version of the plugin you wish to install."
      case PluginSource.GITHUB:
        return "Please specify the URL to a Github repository which contains built plugin releases. If this is a private repo you can provide a token to access it."
      case PluginSource.FILE:
        return "Please provide a built plugin TAR archive. You can build a plugin locally using the Budibase CLI."
    }
  }

  const authFor = (source: PluginSource) => {
    switch (source) {
      case PluginSource.GITHUB:
        return textValues["Github Token"]
      case PluginSource.URL:
        return headers
    }
  }

  // Save is disabled until there's a file or a URL
  async function save() {
    try {
      if (source === PluginSource.FILE) {
        if (file) {
          await plugins.uploadPlugin(file)
        }
      } else {
        const url = textValues["URL"]
        if (url) {
          await plugins.createPlugin(source, url, authFor(source))
        }
      }
      notifications.success("Plugin added successfully.")
    } catch (err) {
      const msg = errorField(err) ?? JSON.stringify(err)
      notifications.error(`Failed to add plugin: ${msg}`)
    }
  }
</script>

<ModalContent
  confirmText={"Save"}
  onConfirm={save}
  disabled={!validation}
  size="M"
  title="Add new plugin"
>
  <div class="form-row">
    <Label size="M">Source</Label>
    <Select bind:value={source} options={sources} />
  </div>
  <Body size="S">{infoMessage(source)}</Body>
  {#each authOptions[source] as option}
    {#if option.name === PluginSource.FILE}
      <div class="form-row">
        <Label size="M">{option.name}</Label>
        <Dropzone
          gallery={false}
          value={file ? [file] : []}
          on:change={e => {
            if (!e.detail || e.detail.length === 0) {
              file = null
            } else {
              file = e.detail[0]
            }
          }}
        />
      </div>
    {:else}
      <div class="form-row">
        <div>
          <Label size="M">{option.name}</Label>
          {#if option.optional}
            <Label size="S" muted><i>Optional</i></Label>
          {/if}
        </div>
        {#if option.name === "Headers"}
          <KeyValueBuilder bind:object={headers} />
        {:else}
          <Input bind:value={textValues[option.name]} />
        {/if}
      </div>
    {/if}
  {/each}
</ModalContent>

<style>
  .form-row {
    display: grid;
    grid-template-columns: 60px 1fr;
    grid-gap: var(--spacing-l);
    align-items: center;
  }
</style>
