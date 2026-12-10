<script lang="ts">
  import { Button, Layout, Modal, Search, Table } from "@budibase/bbui"
  import { sdk } from "@budibase/shared-core"
  import { auth } from "@/stores/portal"
  import { bb } from "@/stores/bb"
  import { restTemplates } from "@/stores/builder/restTemplates"
  import RouteActions from "@/settings/components/RouteActions.svelte"
  import ConnectRestTemplateRenderer from "./_components/ConnectRestTemplateRenderer.svelte"
  import ImportRestTemplateModal from "./_components/ImportRestTemplateModal.svelte"
  import RestTemplateActionsRenderer from "./_components/RestTemplateActionsRenderer.svelte"
  import RestTemplateIconRenderer from "./_components/RestTemplateIconRenderer.svelte"

  let searchValue = $state("")
  let templateModal = $state<Modal>()
  let modalKey = $state(0)

  const customRenderers = [
    { column: "icon", component: RestTemplateIconRenderer },
    { column: "connect", component: ConnectRestTemplateRenderer },
  ]
  const importedRenderers = [
    ...customRenderers,
    { column: "more", component: RestTemplateActionsRenderer },
  ]
  const prebuiltSchema = {
    icon: { width: "40px" },
    name: { width: "200px" },
    description: { width: "1fr" },
    connect: { width: "100px", align: "Right" },
  }

  let locked = $derived($bb.settings.locked)
  let isAdmin = $derived(sdk.users.isAdmin($auth.user))
  let importedSchema = $derived(
    isAdmin
      ? { ...prebuiltSchema, more: { width: "40px", align: "Right" } }
      : prebuiltSchema
  )

  let importedTemplates = $derived(
    $restTemplates.templates
      .filter(template => template.custom)
      .sort((a, b) => a.name.localeCompare(b.name))
  )
  let filteredImportedTemplates = $derived(
    importedTemplates.filter(template =>
      searchValue
        ? template.name.toLowerCase().includes(searchValue.toLowerCase())
        : true
    )
  )
  let prebuiltTemplates = $derived(
    $restTemplates.templates
      .filter(template => !template.custom)
      .filter(template =>
        searchValue
          ? template.name.toLowerCase().includes(searchValue.toLowerCase())
          : true
      )
      .sort((a, b) => a.name.localeCompare(b.name))
  )

  const importSpec = () => {
    modalKey += 1
    templateModal?.show()
  }
</script>

<Layout noPadding gap="XS">
  <RouteActions>
    {#if locked}
      <Button secondary on:click={() => bb.clearSettings()}>Cancel</Button>
    {:else}
      <div class="route-actions">
        <div class="search">
          <Search
            placeholder="Search templates"
            value={searchValue}
            on:change={event => (searchValue = event.detail)}
          />
        </div>
        {#if isAdmin}
          <Button size="M" cta on:click={importSpec}>Import OpenAPI spec</Button
          >
        {/if}
      </div>
    {/if}
  </RouteActions>

  {#if importedTemplates.length}
    <section>
      <div class="section-header">
        <div class="section-title">Imported API specs</div>
      </div>

      <div class="imported-table">
        <Table
          compact
          data={filteredImportedTemplates}
          schema={importedSchema}
          customRenderers={importedRenderers}
          hideHeader
          rounded
          placeholderText="No templates found"
          allowClickRows={false}
          allowEditRows={false}
        />
      </div>
    </section>
  {/if}

  <section>
    <div class="section-header">
      <div class="section-title">Pre-built OpenAPI templates</div>
    </div>

    <div class="prebuilt-table">
      <Table
        compact
        data={prebuiltTemplates}
        schema={prebuiltSchema}
        {customRenderers}
        hideHeader
        rounded
        placeholderText="No templates found"
        allowClickRows={false}
        allowEditRows={false}
      />
    </div>
  </section>
</Layout>

<Modal bind:this={templateModal}>
  {#key modalKey}
    <ImportRestTemplateModal
      onCancel={() => templateModal?.hide()}
      onUploaded={() => templateModal?.hide()}
    />
  {/key}
</Modal>

<style>
  section {
    display: flex;
    min-width: 0;
    flex-direction: column;
    gap: var(--spacing-xs);
  }

  section:first-child {
    margin-top: var(--spacing-l);
  }

  section + section {
    margin-top: var(--spacing-l);
  }

  section:last-child {
    gap: var(--spacing-l);
  }

  .section-header {
    display: flex;
    height: 24px;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
  }

  .search {
    width: 200px;
  }

  .search :global(.spectrum-Form-item) {
    width: 100%;
  }

  .route-actions {
    display: flex;
    align-items: center;
    gap: var(--spacing-s);
  }

  .imported-table :global(.placeholder),
  .prebuilt-table :global(.placeholder) {
    height: var(--row-height);
    padding: 0 var(--spacing-l);
  }

  .imported-table :global(.placeholder-content),
  .prebuilt-table :global(.placeholder-content) {
    flex-direction: row;
    gap: var(--spacing-s);
  }

  .imported-table :global(.placeholder-content div),
  .prebuilt-table :global(.placeholder-content div) {
    margin-top: 0;
  }

  .section-title {
    color: var(--grey-7, #a2a2a2);
    font-size: 13px;
  }

  @media (max-width: 720px) {
    .search {
      width: 220px;
    }
  }
</style>
