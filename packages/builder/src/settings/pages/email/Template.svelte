<script lang="ts">
  import { onMount, tick, getContext, untrack } from "svelte"
  import {
    Button,
    Heading,
    Body,
    Layout,
    notifications,
    Tabs,
    Tab,
  } from "@budibase/bbui"
  import { email } from "@/stores/portal/email"
  import Editor from "@/components/integration/QueryEditor.svelte"
  import TemplateBindings from "./_components/TemplateBindings.svelte"
  import type { Template, GlobalTemplateBinding } from "@budibase/types"
  import { type Routing } from "@/types/routing"
  import { type Readable } from "svelte/store"
  import RouteActions from "@/settings/components/RouteActions.svelte"
  import { licensing } from "@/stores/portal"
  import LockedFeature from "@/pages/builder/_components/LockedFeature.svelte"

  const routing: Readable<Routing> = getContext("routing")

  // QueryEditor component interface based on exposed methods
  interface QueryEditor {
    set: (newValue: string, opts?: string) => Promise<void>
    update: (_: string) => void
    resize: () => void
    focus: () => void
    insertAtCursor: (_: string) => void
  }

  // Binding tab select event handler
  function handleBindingTabSelect(event: CustomEvent<string>): void {
    selectedBindingTab = event.detail
  }

  let htmlEditor = $state<QueryEditor | null>(null)
  let mounted = $state(false)

  // this is the email purpose
  const params = $derived($routing?.params)
  const template: string | undefined = $derived(params?.templateId)

  const selectedTemplate = $derived(
    $email.templates?.find(({ purpose }) => purpose === template)
  )
  const definition = $derived(
    template ? $email.definitions?.info[template] : undefined
  )
  const baseTemplate = $derived(
    $email.templates?.find(({ purpose }) => purpose === "base")
  )
  const templateBindings = $derived(
    selectedTemplate?.purpose
      ? $email.definitions?.bindings?.[selectedTemplate.purpose] || []
      : []
  )

  // The editor's text. It's also written into the store's template object,
  // which is what the save sends, but the store isn't deeply reactive. It only
  // applies to the object it was typed into: when a refetch replaces the
  // store's templates, the page follows the new object. Raw, so the object is
  // compared by identity rather than wrapped in a proxy
  let edit = $state.raw<{ template: Template; contents: string }>()
  const contents = $derived(
    edit && edit.template === selectedTemplate
      ? edit.contents
      : selectedTemplate?.contents
  )
  const previewContent = $derived(
    makePreviewContent(baseTemplate, selectedTemplate, contents)
  )

  // Set initial binding tab based on available bindings
  let selectedBindingTab = $state(
    untrack(() => (templateBindings.length ? "Template" : "Common"))
  )

  async function saveTemplate(): Promise<void> {
    try {
      if (!selectedTemplate) {
        notifications.error("No template selected to save")
        return
      }
      // Save your template config
      await email.saveTemplate(selectedTemplate)
      notifications.success("Template saved")
    } catch (error) {
      notifications.error("Failed to update template settings")
    }
  }

  function setTemplateBinding(binding: GlobalTemplateBinding): void {
    if (!selectedTemplate) {
      console.warn("No template selected")
      return
    }
    if (!htmlEditor) {
      console.warn("Editor not available")
      return
    }

    // Insert the binding at the current cursor position
    const bindingText = `{{ ${binding.name} }}`
    htmlEditor.insertAtCursor(bindingText)
  }

  function makePreviewContent(
    baseTemplate: Template | undefined,
    selectedTemplate: Template | undefined,
    contents: string | undefined
  ): string {
    if (!selectedTemplate) {
      return ""
    }
    if (selectedTemplate.purpose === "base") {
      return contents ?? ""
    }
    const base: string = baseTemplate?.contents ?? ""
    return base.replace("{{ body }}", contents ?? "")
  }

  onMount(() => {
    mounted = true
  })

  async function fixMountBug(event: CustomEvent<string>): Promise<void> {
    const { detail } = event
    if (detail === "Edit") {
      await tick()
      mounted = true
    } else {
      mounted = false
    }
  }

  function handleEditorChange(event: CustomEvent<{ value: string }>): void {
    if (selectedTemplate) {
      selectedTemplate.contents = event.detail.value
      edit = { template: selectedTemplate, contents: event.detail.value }
    }
  }
</script>

<LockedFeature
  planType="Pro plan"
  description="Customise the email templates sent by Budibase."
  enabled={$licensing.customiseEmailsEnabled}
  upgradeButtonClick={licensing.goToUpgradePage}
>
  <Layout gap="S" noPadding>
    <Layout gap="XS" noPadding>
      <Heading size="XS">{definition?.name}</Heading>
      <Body size="S">
        {definition?.description}
        <br />
        Change the email template here. Add dynamic content by using the bindings
        menu on the right.
      </Body>
    </Layout>

    <div>
      <Tabs noHorizPadding selected="Edit" on:select={fixMountBug}>
        <Tab title="Edit">
          <div class="template-editor">
            <div class="template-text-editor">
              <Editor
                editorHeight={640}
                bind:this={htmlEditor}
                mode="handlebars"
                on:change={handleEditorChange}
                value={contents}
              />
            </div>
            <div class="bindings-editor">
              <Heading size="XS">Bindings</Heading>
              {#if mounted}
                <Tabs
                  noHorizPadding
                  selected={selectedBindingTab}
                  on:select={handleBindingTabSelect}
                >
                  <Tab title="Template">
                    <TemplateBindings
                      bindings={templateBindings}
                      onBindingClick={setTemplateBinding}
                    />
                  </Tab>
                  <Tab title="Common">
                    <TemplateBindings
                      bindings={$email?.definitions?.bindings?.common || []}
                      onBindingClick={setTemplateBinding}
                    />
                  </Tab>
                </Tabs>
              {/if}
            </div>
          </div>
        </Tab>
        <Tab title="Preview">
          <div class="preview">
            <iframe title="preview" srcdoc={previewContent}></iframe>
          </div>
        </Tab>
      </Tabs>
    </div>

    <RouteActions>
      <Button cta on:click={saveTemplate}>Save</Button>
    </RouteActions>
  </Layout>
</LockedFeature>

<style>
  .template-editor {
    display: flex;
    flex-direction: row;
    justify-content: flex-start;
    align-items: stretch;
    flex-wrap: wrap;
    grid-gap: var(--spacing-xl);
    margin-top: var(--spacing-xl);
    overflow: hidden;
    height: 640px;
  }
  .template-text-editor {
    flex: 1 1 0;
    min-width: 250px;
    margin-top: calc(-1 * var(--spacing-s));
  }
  .bindings-editor {
    flex: 0 0 300px;
  }

  .preview {
    height: 640px;
    margin-top: var(--spacing-xl);
    position: relative;
    border-radius: 4px;
    overflow: hidden;
  }
  iframe {
    width: 100%;
    height: 100%;
    border: none;
  }
</style>
