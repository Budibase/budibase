<script lang="ts">
  import { goto, isActive } from "@roxi/routify"
  import type {
    ImportRestQueryInfoRequest,
    ImportRestQueryInfoResponse,
    Datasource,
    UIInternalDatasource,
    DynamicVariable,
  } from "@budibase/types"
  import {
    type OAuth2Config,
    type UIWorkspaceConnection,
    AUTH_TYPE_OPTIONS,
  } from "@/types"
  import { workspaceStore } from "@/stores/builder/workspace"
  import {
    datasources,
    hasRestTemplate,
    getRestTemplateIdentifier,
  } from "@/stores/builder/datasources"
  import { sortedIntegrations as integrations } from "@/stores/builder/sortedIntegrations"
  import { IntegrationTypes } from "@/constants/backend"
  import { queries } from "@/stores/builder/queries"
  import { oauth2 } from "@/stores/builder/oauth2"
  import { workspaceConnections } from "@/stores/builder/workspaceConnection"
  import { restTemplates } from "@/stores/builder/restTemplates"
  import { licensing, environment } from "@/stores/portal"
  import { bb } from "@/stores/bb"
  import {
    getRestBindings,
    readableToRuntimeBinding,
    runtimeToReadableMap,
  } from "@/dataBinding"
  import RouteActions from "@/settings/components/RouteActions.svelte"
  import {
    Button,
    Badge,
    Input,
    Layout,
    Divider,
    Icon,
    Helpers,
    TooltipType,
    TooltipPosition,
    Label,
    Select,
    Toggle,
    notifications,
  } from "@budibase/bbui"
  import { cloneDeep, isEqual } from "lodash"
  import { API } from "@/api"
  import { confirm } from "@/helpers"
  import { getRestTemplateImportInfoRequest } from "@/helpers/restTemplates"
  import HTTPAuthEditor from "./HTTPAuthEditor.svelte"
  import OAuth2Editor from "./OAuth2Editor.svelte"
  import ServerUrlInput from "./ServerUrlInput.svelte"
  import {
    RestAuthType,
    type RestAuthConfig,
    type BasicRestAuthConfig,
    type BearerRestAuthConfig,
    type RestTemplateId,
    OAuth2CredentialsMethod,
    OAuth2GrantType,
  } from "@budibase/types"

  import { tick, onDestroy, untrack } from "svelte"
  import KeyValueBuilder from "@/components/integration/KeyValueBuilder.svelte"
  import {
    keyValueArrayToRecord,
    isValidEndpointUrl,
  } from "@/components/integration/query"
  import ViewDynamicVariables from "@/pages/builder/workspace/[workspaceId]/data/datasource/[datasourceId]/_components/panels/Variables/ViewDynamicVariables.svelte"
  import DeleteDataConfirmationModal from "@/components/backend/modals/DeleteDataConfirmationModal.svelte"

  interface Props {
    selected: UIWorkspaceConnection | undefined
  }

  let { selected }: Props = $props()

  $goto
  $isActive

  type HTTPRestAuthConfig = BasicRestAuthConfig | BearerRestAuthConfig
  type Mode = "auth" | "creds" | "advanced"

  // Form data
  interface ConnectionFormData {
    name: string
    baseUrl: string
    authConfigs: RestAuthConfig[]
    defaultHeaders: Record<string, string>
    staticVariables: Record<string, string>
    queryParams: Record<string, string>
    rejectUnauthorized: boolean
    downloadImages: boolean
  }

  const getConnectionKey = (connection: UIWorkspaceConnection | undefined) =>
    connection
      ? `${connection.source}:${connection.sourceId}:${connection.templateId}`
      : undefined

  // The form is always replaced, never mutated, so it doesn't need deep state
  let data = $state.raw<Partial<ConnectionFormData>>({})
  let originalData = $state.raw<Partial<ConnectionFormData>>({})
  let initialised = $state(false)
  let saving = $state(false)
  let mode = $state<Mode>("auth")
  let errors = $state.raw<Record<string, string>>({})
  let openApiInfo = $state.raw<ImportRestQueryInfoResponse>()
  let loadingOpenApiInfo = $state(false)
  let pickedChildId = $state<string>()
  let addHeader = $state<KeyValueBuilder<unknown>>()
  let addVariable = $state<KeyValueBuilder<unknown>>()
  let addQueryParam = $state<KeyValueBuilder<unknown>>()
  let headerFieldsCount = $state(0)
  let variableFieldsCount = $state(0)
  let queryParamFieldsCount = $state(0)
  let authEditors = $state<Array<HTTPAuthEditor | OAuth2Editor>>([])
  let authValid = $state(true)
  let deleteModal = $state<DeleteDataConfirmationModal>()
  let hadDatasource = false
  let connectionKey = untrack(() => getConnectionKey(selected))

  // Connection state
  let datasource = $derived(
    selected?.source === "datasource"
      ? $datasources.list.find(ds => ds._id === selected.sourceId)
      : undefined
  )
  let isDatasource = $derived(selected?.source === "datasource")
  let isNewConnection = $derived(isDatasource && !datasource)
  let isOAuth2 = $derived(selected?.source === "oauth2")

  // Template
  // Resolve template and child selection
  let template = $derived(
    restTemplates.get(getRestTemplateIdentifier(datasource)) ||
      (selected?.templateId
        ? restTemplates.getById(selected.templateId)
        : undefined)
  )
  let isIndependentCollection = $derived(
    template?.connectionMode === "independent" &&
      (template.templates?.length ?? 0) > 0
  )
  let showChildPicker = $derived(
    isIndependentCollection && (template?.templates?.length ?? 0) > 1
  )
  // A collection with a single API has nothing to pick
  let onlyChild = $derived(
    isIndependentCollection && template?.templates?.length === 1
      ? template.templates[0]
      : undefined
  )
  let selectedChildId = $derived(pickedChildId ?? onlyChild?.id)
  let childTemplate = $derived(
    isIndependentCollection && selectedChildId
      ? template?.templates?.find(t => t.id === selectedChildId)
      : undefined
  )
  let spec = $derived((childTemplate ?? template)?.specs?.[0])
  let openApiInfoRequest = $derived(
    getRestTemplateImportInfoRequest(spec, (childTemplate ?? template)?.id)
  )

  let serverOptions = $derived(
    openApiInfo?.servers?.length
      ? openApiInfo.servers
      : (template?.mixin?.servers ?? [])
  )

  // Save state
  let hasChanges = $derived(
    isNewConnection || (initialised && !isEqual(data, originalData))
  )
  let hasDraft = $derived(!!$workspaceConnections.draft)
  let hasErrors = $derived(Object.keys(errors).length > 0)
  let childPickerIncomplete = $derived(
    showChildPicker && isNewConnection && !selectedChildId
  )
  let saveDisabled = $derived(
    !hasChanges || saving || hasErrors || childPickerIncomplete
  )

  // OAuth2
  let oauth2Cfg = $derived(
    isOAuth2
      ? $oauth2.configs.find(c => c._id === selected?.sourceId)
      : undefined
  )

  // Auth
  let authConfigs = $derived(data.authConfigs || [])
  const authTypeOptions = AUTH_TYPE_OPTIONS.filter(
    o => o.value !== RestAuthType.API_KEY
  )
  let canAddConfig = $derived(authConfigs.length === 0 || authValid)

  // Bindings / display
  let restBindings = $derived.by(() => {
    $environment
    $licensing
    return getRestBindings()
  })
  let restIntegration = $derived(
    ($integrations || []).find(i => i.name === IntegrationTypes.REST)
  )
  let parsedHeaders = $derived(
    runtimeToReadableMap(restBindings, data.defaultHeaders)
  )
  let parsedQueryParams = $derived(
    runtimeToReadableMap(restBindings, data.queryParams)
  )

  const init = (
    isInitialised: boolean,
    connection: UIWorkspaceConnection | undefined,
    oauth2Configs: OAuth2Config[]
  ) => {
    if (isInitialised || !connection) {
      return
    }

    let authConfigs: RestAuthConfig[]
    if (connection.source === "oauth2") {
      const cfg = oauth2Configs.find(c => c._id === connection.sourceId)
      // If oauth2 configs haven't loaded yet, don't mark initialised —
      // this runs again once they arrive
      if (!cfg) return
      authConfigs = [
        cloneDeep({ ...cfg, type: RestAuthType.OAUTH2 }) as RestAuthConfig,
      ]
    } else {
      authConfigs = cloneDeep(connection.auth || []) as RestAuthConfig[]
    }

    initialised = true

    const ds =
      connection.source === "datasource"
        ? $datasources.list.find(d => d._id === connection.sourceId)
        : undefined

    const initial: Partial<ConnectionFormData> = {
      name: connection.name || (!ds && onlyChild?.name) || "",
      baseUrl: ds?.config?.url || "",
      authConfigs,
      defaultHeaders: cloneDeep(connection.props?.headers || {}),
      staticVariables: cloneDeep(connection.props?.staticVariables || {}),
      queryParams: cloneDeep(connection.props?.query || {}),
      rejectUnauthorized: ds?.config?.rejectUnauthorized ?? true,
      downloadImages: ds?.config?.downloadImages ?? true,
    }
    data = { ...initial }
    originalData = cloneDeep(initial)
    headerFieldsCount = Object.keys(initial.defaultHeaders || {}).length
    variableFieldsCount = Object.keys(initial.staticVariables || {}).length
    queryParamFieldsCount = Object.keys(initial.queryParams || {}).length
  }

  async function fetchOpenApiInfo(request: ImportRestQueryInfoRequest) {
    loadingOpenApiInfo = true
    try {
      openApiInfo = await API.getImportInfo(request)
    } finally {
      loadingOpenApiInfo = false
    }
  }

  const asHTTPAuth = (auth: RestAuthConfig): HTTPRestAuthConfig =>
    auth as HTTPRestAuthConfig

  // This ensures that api template variables make it into the
  // list as locked keys
  const seedTemplateStaticVariables = (
    apiInfo: ImportRestQueryInfoResponse | undefined
  ) => {
    if (!apiInfo?.staticVariables) {
      return
    }
    const existing = data.staticVariables || {}
    const missing = Object.entries(apiInfo.staticVariables).filter(
      ([key]) => existing[key] == null
    )
    if (missing.length) {
      data = {
        ...data,
        staticVariables: { ...existing, ...Object.fromEntries(missing) },
      }
    }
  }

  // Leave the page once a datasource that was here has been deleted
  $effect(() => {
    if (datasource) {
      hadDatasource = true
    } else if (hadDatasource) {
      bb.settings("/connections/api-connections")
    }
  })

  // Reset child selection when navigating to a different connection
  $effect.pre(() => {
    const key = getConnectionKey(selected)
    if (key === connectionKey) {
      return
    }
    connectionKey = key
    pickedChildId = undefined
    openApiInfo = undefined
  })

  // Initialisation. Runs before the first render, and again when the
  // connection or the OAuth2 configs change, until the form is filled
  $effect.pre(() => {
    const connection = selected
    const oauth2Configs = $oauth2.configs
    const isInitialised = initialised
    untrack(() => init(isInitialised, connection, oauth2Configs))
  })

  // Fetch OpenAPI info from the active spec
  $effect(() => {
    const request = openApiInfoRequest
    if (request) {
      untrack(() => fetchOpenApiInfo(request))
    }
  })

  // Seed values derived from the OpenAPI info
  $effect(() => {
    const apiInfo = openApiInfo
    untrack(() => seedTemplateStaticVariables(apiInfo))
  })

  const onAuthConfigUpdate = (updated: RestAuthConfig) => {
    const current = data.authConfigs || []
    if (current.some(c => c._id === updated._id)) {
      data = {
        ...data,
        authConfigs: current.map(c => (c._id === updated._id ? updated : c)),
      }
    }
    if (!canAddConfig) {
      authValid = authEditors.filter(Boolean).every(e => e.getConfig() !== null)
    }
  }

  const onAuthTypeChange = (authType: RestAuthType, existingId: string) => {
    if (!authType) return
    const newCfg = createAuthConfig(authType)
    if (!newCfg) {
      notifications.error(`Invalid auth type: ${authType}`)
      return
    }
    newCfg._id = existingId
    data = {
      ...data,
      authConfigs: (data.authConfigs || []).map(c =>
        c._id === existingId ? newCfg : c
      ),
    }
  }

  const addAuthConfig = (authType: RestAuthType) => {
    if (!authType) return
    if (!validateAuth()) {
      authValid = false
      return
    }
    authValid = true

    let newConfig = createAuthConfig(authType)
    if (!newConfig) {
      notifications.error(`Invalid auth type: ${authType}`)
      return
    }
    data = { ...data, authConfigs: [...(data.authConfigs || []), newConfig] }
  }

  const createAuthConfig = (
    authType: RestAuthType
  ): RestAuthConfig | undefined => {
    const _id = Helpers.uuid()
    const name = ""

    switch (authType) {
      case RestAuthType.BASIC:
        return {
          _id,
          name,
          type: RestAuthType.BASIC,
          config: { username: "", password: "" },
        }
      case RestAuthType.BEARER:
        return {
          _id,
          name,
          type: RestAuthType.BEARER,
          config: { token: "" },
        }
      case RestAuthType.OAUTH2:
        return {
          _id,
          name,
          type: RestAuthType.OAUTH2,
          url: "",
          clientId: "",
          clientSecret: "",
          method: OAuth2CredentialsMethod.HEADER,
          grantType: OAuth2GrantType.CLIENT_CREDENTIALS,
        }
    }
  }

  const deleteAuthConfig = (id: string) => {
    if (!id) return
    data = {
      ...data,
      authConfigs: (data.authConfigs || []).filter(c => c._id !== id),
    }
  }

  const createNewDatasource = async () => {
    if (!restIntegration) {
      throw new Error("REST integration unavailable")
    }
    const ds = await datasources.create({
      integration: restIntegration,
      config: {
        url: normaliseBaseUrl(data.baseUrl || "") ?? "",
        authConfigs: data.authConfigs || [],
        staticVariables: data.staticVariables || {},
        defaultHeaders: data.defaultHeaders || {},
        defaultQueryParameters: data.queryParams || {},
        rejectUnauthorized: data.rejectUnauthorized ?? true,
        downloadImages: data.downloadImages ?? true,
      },
      name: data.name,
      // A single-API collection keeps the collection's ID, which the store
      // counts when numbering duplicate names
      restTemplateId: (pickedChildId ?? selected?.templateId) as
        | RestTemplateId
        | undefined,
    })
    originalData = cloneDeep(data)
    notifications.success("Connection created")
    if ($workspaceConnections.draft) {
      workspaceConnections.updateDraft({
        templateId: ds.restTemplateId,
        query: { datasourceId: ds._id },
      })
      bb.hideSettings(`/connections/api-connections/${ds._id}`)
    } else {
      bb.settings(`/connections/api-connections/${ds._id}`)
    }
  }

  const updateDatasource = async () => {
    if (!datasource?._id || !datasource?._rev) {
      return
    }
    const { entities, ...rest } = datasource
    const updatedDatasource: Datasource = {
      ...rest,
      name: data.name!,
      config: {
        ...datasource.config,
        url: normaliseBaseUrl(data.baseUrl ?? "") ?? data.baseUrl,
        authConfigs: data.authConfigs,
        staticVariables: data.staticVariables,
        defaultHeaders: data.defaultHeaders,
        defaultQueryParameters: data.queryParams,
        rejectUnauthorized: data.rejectUnauthorized,
        downloadImages: data.downloadImages,
      },
    }

    const resp = await API.updateDatasource(updatedDatasource)
    datasources.replaceDatasource(resp.datasource._id!, resp.datasource)
    await tick()
    init(false, selected, $oauth2.configs)
    notifications.success("API updated")
  }

  const validateAuth = (): boolean => {
    return authEditors
      .filter(Boolean)
      .every(e => e.getConfig({ showErrors: true }) !== null)
  }

  // Legacy oauth2 doc updates
  const updateOAuth2 = async () => {
    const oauth2Index = (data.authConfigs || []).findIndex(
      c => c.type === RestAuthType.OAUTH2
    )
    const oauth2Editor =
      oauth2Index >= 0 ? (authEditors[oauth2Index] as OAuth2Editor) : undefined
    const config = oauth2Editor?.getConfig({ showErrors: true })
    if (!config || !oauth2Cfg?._id) {
      return
    }
    await oauth2.edit({
      ...config,
      _id: oauth2Cfg._id,
      _rev: oauth2Cfg._rev,
    })
    originalData = cloneDeep(data)
    notifications.success("Settings saved")
  }

  const normaliseBaseUrl = (url: string) => {
    if (!isValidEndpointUrl(url)) return null
    return url.replace(/\/$/, "")
  }

  const validateBaseUrl = (newErrors: Record<string, string>) => {
    if (data.baseUrl && normaliseBaseUrl(data.baseUrl) === null) {
      newErrors.baseUrl = "Must be a valid http or https URL"
    } else {
      delete newErrors.baseUrl
    }
  }

  const validateName = ({
    errors: newErrors,
    allowTaken = false,
  }: {
    errors: Record<string, string>
    allowTaken?: boolean
  }) => {
    if (!data.name) {
      newErrors.name = "Name is required"
    } else if (
      !allowTaken &&
      $datasources.list.some(
        ds => ds.name === data.name && ds._id !== datasource?._id
      )
    ) {
      newErrors.name = "A connection with this name already exists"
    } else {
      delete newErrors.name
    }
  }

  const onSave = async () => {
    const newErrors = { ...errors }
    // A new connection may keep a taken name, such as its template's:
    // datasources.create numbers it ("TestFake" is saved as "TestFake 2")
    validateName({ errors: newErrors, allowTaken: isNewConnection })
    validateBaseUrl(newErrors)
    if (childPickerIncomplete) {
      newErrors.childId = "Please select an API"
    } else {
      delete newErrors.childId
    }
    errors = newErrors
    if (hasErrors || !validateAuth()) {
      return
    }
    saving = true
    try {
      if (isDatasource && !datasource) {
        await createNewDatasource()
      } else if (isDatasource) {
        await updateDatasource()
      } else if (isOAuth2) {
        await updateOAuth2()
      }
    } catch (e: any) {
      notifications.error("Failed to save connection")
    } finally {
      saving = false
    }
  }

  const openInApiEditor = () => {
    if (!datasource?._id) {
      return
    }
    const datasourceId = datasource._id
    const firstQuery = $queries.list.find(q => q.datasourceId === datasourceId)
    const targetPath = firstQuery?._id
      ? `/builder/workspace/${$workspaceStore.appId}/apis/query/${firstQuery._id}`
      : `/builder/workspace/${$workspaceStore.appId}/apis/query/new/${datasourceId}`
    if ($isActive(targetPath)) {
      bb.hideSettings()
      return
    }
    $goto(targetPath)
  }

  const onHeadersChange = (
    headers: Array<{ name: string; value: unknown }>
  ) => {
    headerFieldsCount = headers.length
    data = {
      ...data,
      defaultHeaders: keyValueArrayToRecord(headers, {
        filterEmpty: true,
        transform: value => readableToRuntimeBinding(restBindings, value),
      }),
    }
  }

  const onStaticVariablesChange = (
    variables: Array<{ name: string; value: unknown }>
  ) => {
    variableFieldsCount = variables.length
    data = {
      ...data,
      staticVariables: keyValueArrayToRecord(variables, {
        filterEmpty: true,
      }),
    }
  }

  const onQueryParamsChange = (
    params: Array<{ name: string; value: unknown }>
  ) => {
    queryParamFieldsCount = params.length
    data = {
      ...data,
      queryParams: keyValueArrayToRecord(params, {
        filterEmpty: true,
        transform: value => readableToRuntimeBinding(restBindings, value),
      }),
    }
  }

  const unregister = bb.registerBeforeClose(async () => {
    const ok = await confirmIfDirty()
    if (ok) unregister()
    return ok
  })
  onDestroy(unregister)

  export async function confirmIfDirty(): Promise<boolean> {
    if (!hasChanges) return true
    return confirm({
      title: "Your changes are not saved",
      body: "Your changes are not yet saved. Do you want to save them before leaving?",
      okText: "Save and continue",
      cancelText: "Discard and continue",
      size: "M",
      onConfirm: async () => {
        try {
          await onSave()
          return true
        } catch {
          return false
        }
      },
      onCancel: () => true,
      onClose: () => false,
    })
  }

  const getTemplateStaticVariableKeys = (
    ds: Datasource | UIInternalDatasource | undefined,
    apiInfo: ImportRestQueryInfoResponse | undefined
  ): string[] => {
    if (ds && hasRestTemplate(ds)) {
      const configured: string[] = ds?.config?.templateStaticVariables || []
      return Array.from(new Set(configured.filter(Boolean)))
    }
    if (apiInfo?.staticVariables) {
      return Object.keys(apiInfo.staticVariables).filter(Boolean)
    }
    return []
  }

  let templateStaticVariableKeys = $derived(
    getTemplateStaticVariableKeys(datasource, openApiInfo)
  )
</script>

<Layout noPadding>
  <Layout gap="S" noPadding>
    <RouteActions>
      <div class="route-buttons">
        {#if !$bb.settings.locked}
          {#if isDatasource && !isNewConnection}
            <Button on:click={() => deleteModal?.show()} quiet overBackground>
              Delete
            </Button>
            {#if !hasDraft}
              <Button size="M" on:click={openInApiEditor} secondary>
                Open in API Editor
              </Button>
            {/if}
          {/if}
        {/if}
        {#if $bb.settings.locked && saveDisabled}
          <Button
            secondary
            size="M"
            on:click={async () => {
              const ok = await confirmIfDirty()
              if (ok) bb.clearSettings()
            }}
          >
            Close
          </Button>
        {:else}
          <Button size="M" disabled={saveDisabled} on:click={onSave} cta>
            {hasDraft && isNewConnection ? "Save and close" : "Save"}
          </Button>
        {/if}
      </div>
    </RouteActions>
    <div class="details-box">
      {#if template?.custom}
        <div class="custom-template-badge">
          <Badge size="S" grey>Custom REST template</Badge>
        </div>
      {/if}
      <Input
        label="Display name"
        placeholder="Type here..."
        value={data.name}
        on:change={e => {
          data = { ...data, name: e.detail }
        }}
        on:blur={() => {
          const e = { ...errors }
          validateName({ errors: e })
          errors = e
        }}
        error={errors.name}
        required
      />
      {#if showChildPicker && isNewConnection}
        <Select
          label="API"
          placeholder="Select an API..."
          value={selectedChildId}
          options={template?.templates ?? []}
          getOptionValue={t => t.id}
          getOptionLabel={t => t.name}
          error={errors.childId}
          on:change={e => {
            pickedChildId = e.detail
            openApiInfo = undefined
            const { childId: _, ...rest } = errors
            errors = rest
            const child = template?.templates?.find(t => t.id === e.detail)
            if (child) {
              data = { ...data, name: child.name }
            }
          }}
          required
        />
      {/if}
      <ServerUrlInput
        label="Base URL"
        value={data.baseUrl ?? ""}
        servers={serverOptions}
        disabled={childPickerIncomplete || loadingOpenApiInfo}
        error={errors.baseUrl}
        onchange={baseUrl => {
          data = { ...data, baseUrl }
        }}
        onblur={() => {
          const e = { ...errors }
          validateBaseUrl(e)
          errors = e
        }}
      />
    </div>
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="nav">
      <div
        class="nav-tab"
        class:match={mode === "auth"}
        onclick={() => (mode = "auth")}
      >
        Authentication
      </div>

      {#if !isOAuth2}
        <div
          class="nav-tab"
          class:match={mode === "creds"}
          onclick={() => (mode = "creds")}
        >
          Credentials
        </div>
      {/if}
      {#if isDatasource}
        <div
          class="nav-tab"
          class:match={mode === "advanced"}
          onclick={() => (mode = "advanced")}
        >
          Advanced
        </div>
      {/if}
    </div>
    <div>
      {#if mode === "auth"}
        <Layout gap="S" noPadding>
          <div class="auth-box">
            {#each authConfigs as auth, i (auth._id + auth.type)}
              <div class="auth-box-item" class:first={i === 0}>
                <Layout gap="S" noPadding>
                  <Select
                    label="Type"
                    value={auth.type}
                    placeholder={false}
                    on:change={e => onAuthTypeChange(e.detail, auth._id!)}
                    options={authTypeOptions}
                    required
                  />
                  {#if auth.type === RestAuthType.BASIC || auth.type === RestAuthType.BEARER}
                    <HTTPAuthEditor
                      bind:this={authEditors[i]}
                      config={asHTTPAuth(auth)}
                      existingConfigs={authConfigs
                        .filter(
                          c =>
                            c.type === RestAuthType.BASIC ||
                            c.type === RestAuthType.BEARER
                        )
                        .map(asHTTPAuth)}
                      onupdate={onAuthConfigUpdate}
                    />
                  {:else if auth.type === RestAuthType.OAUTH2}
                    <OAuth2Editor
                      bind:this={authEditors[i]}
                      config={auth}
                      existingConfigs={authConfigs.filter(
                        c => c.type === RestAuthType.OAUTH2
                      )}
                      onupdate={onAuthConfigUpdate}
                    />
                  {/if}
                  {#if isDatasource}
                    <div>
                      <Button
                        quiet
                        overBackground
                        on:click={() => auth._id && deleteAuthConfig(auth._id)}
                      >
                        Delete
                      </Button>
                    </div>
                  {/if}
                </Layout>
              </div>
            {/each}
          </div>

          {#if isDatasource}
            <div>
              <Button
                quiet
                secondary
                disabled={!canAddConfig}
                on:click={() => addAuthConfig(RestAuthType.BASIC)}
              >
                Add authentication
              </Button>
            </div>
          {/if}
        </Layout>
      {:else if mode === "advanced"}
        <div class="details-box details-box--no-padding">
          <div class="settings-item first">
            <div class="settings-item-text">
              <span>Reject Unauthorized</span>
              <span class="settings-item-blurb">
                Reject requests to servers with invalid or self-signed SSL
                certificates.
              </span>
            </div>
            <Toggle
              value={data.rejectUnauthorized ?? true}
              on:change={e => {
                data = { ...data, rejectUnauthorized: e.detail }
              }}
            />
          </div>
          <div class="settings-item">
            <div class="settings-item-text">
              <span>Download images</span>
              <span class="settings-item-blurb"
                >Download and return image responses as base64 data.</span
              >
            </div>
            <Toggle
              value={data.downloadImages ?? true}
              on:change={e => {
                data = { ...data, downloadImages: e.detail }
              }}
            />
          </div>
        </div>
      {:else}
        <Layout gap="M" noPadding>
          <Divider noMargin noGrid size="S" />
          <Layout gap="XXS" noPadding>
            <div class="prop-table-header">
              <Label>URL parameters</Label>
              <div class="icon-wrap">
                <Icon
                  name="plus"
                  hoverable
                  on:click={() => addQueryParam?.addEntry()}
                  tooltip="Add"
                  tooltipType={TooltipType.Info}
                  tooltipPosition={TooltipPosition.Top}
                ></Icon>
              </div>
            </div>
            {#if Object.keys(parsedQueryParams || {}).length === 0 && queryParamFieldsCount === 0}
              <div class="add-entry-placeholder">
                No URL parameters configured
              </div>
            {/if}
            <KeyValueBuilder
              bind:this={addQueryParam}
              object={parsedQueryParams}
              on:change={evt => onQueryParamsChange(evt.detail.fields)}
              noAddButton
              bindings={restBindings}
              drawerForceModal
              drawerZIndex={1003}
            />
          </Layout>
          <Layout gap="XXS" noPadding>
            <div class="prop-table-header">
              <Label>Headers</Label>
              <div class="icon-wrap">
                <Icon
                  name="plus"
                  hoverable
                  on:click={() => addHeader?.addEntry()}
                  tooltip="Add"
                  tooltipType={TooltipType.Info}
                  tooltipPosition={TooltipPosition.Top}
                ></Icon>
              </div>
            </div>
            {#if Object.keys(parsedHeaders || {}).length === 0 && headerFieldsCount === 0}
              <div class="add-entry-placeholder">No headers configured</div>
            {/if}
            <KeyValueBuilder
              bind:this={addHeader}
              object={parsedHeaders}
              on:change={evt => onHeadersChange(evt.detail.fields)}
              noAddButton
              bindings={restBindings}
              drawerForceModal
              drawerZIndex={1003}
            />
          </Layout>
          <Layout gap="XXS" noPadding>
            <div class="prop-table-header">
              <Label>Static Variables</Label>
              <div class="icon-wrap">
                <Icon
                  name="plus"
                  hoverable
                  on:click={() => addVariable?.addEntry()}
                  tooltip="Add"
                  tooltipType={TooltipType.Info}
                  tooltipPosition={TooltipPosition.Top}
                ></Icon>
              </div>
            </div>
            {#if Object.keys(data.staticVariables || {}).length === 0 && variableFieldsCount === 0}
              <div class="add-entry-placeholder">No variables configured</div>
            {/if}
            <KeyValueBuilder
              bind:this={addVariable}
              name="Variable"
              keyPlaceholder="Name"
              object={data.staticVariables || {}}
              lockedKeys={templateStaticVariableKeys}
              on:change={evt => onStaticVariablesChange(evt.detail.fields)}
              noAddButton
            />
          </Layout>
          {#if isDatasource && datasource}
            <Layout gap="XXS" noPadding>
              <div class="prop-table-header">
                <Label>Dynamic Variables</Label>
              </div>
              <ViewDynamicVariables
                {datasource}
                onRowClick={(dv: DynamicVariable) => {
                  bb.hideSettings()
                  $goto(
                    `/builder/workspace/${$workspaceStore.appId}/apis/query/${dv.queryId}`
                  )
                }}
              />
            </Layout>
          {/if}
        </Layout>
      {/if}
    </div>
  </Layout>
</Layout>

<DeleteDataConfirmationModal
  bind:this={deleteModal}
  source={datasource}
  onDeleted={() => bb.settings("/connections/api-connections")}
/>

<style>
  .icon-wrap {
    width: 20px;
  }
  .prop-table-header {
    display: flex;
    justify-content: space-between;
  }
  .nav {
    display: flex;
    gap: var(--spacing-l);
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

  .nav-tab:hover {
    color: var(--spectrum-global-color-gray-900);
  }

  .match {
    color: var(--spectrum-global-color-gray-900);
  }

  .route-buttons {
    display: flex;
    gap: var(--spacing-xl);
  }

  .auth-box {
    display: flex;
    flex-direction: column;
    border: 1px solid var(--spectrum-global-color-gray-300);
    border-radius: var(--border-radius-m);
  }

  .auth-box-item {
    padding: var(--spacing-l);
    border-top: 1px solid var(--spectrum-global-color-gray-200);
  }

  .auth-box-item.first {
    border-top: none;
  }

  .details-box {
    display: flex;
    flex-direction: column;
    gap: var(--spacing-l);
    padding: var(--spacing-l);
    border: 1px solid var(--spectrum-global-color-gray-300);
    border-radius: var(--border-radius-m);
  }

  .custom-template-badge {
    display: flex;
  }

  .details-box--no-padding {
    padding: 0;
    gap: 0;
  }

  .details-box :global(label) {
    margin-top: 0;
    padding-top: 0;
  }

  .settings-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: var(--spacing-m) var(--spacing-l);
    gap: var(--spacing-xl);
    border-top: 1px solid var(--spectrum-global-color-gray-200);
  }

  .settings-item.first {
    border-top: none;
  }

  .settings-item-text {
    display: flex;
    flex-direction: column;
    gap: var(--spacing-xs);
    font-size: var(--font-size-s);
  }

  .settings-item-blurb {
    font-size: var(--font-size-xs);
    color: var(--spectrum-global-color-gray-600);
  }

  .settings-item :global(.spectrum-Switch) {
    margin-right: 0;
  }

  .add-entry-placeholder {
    display: flex;
    align-items: center;
    justify-content: center;
    padding: var(--spacing-m);
    border: 1px solid var(--spectrum-global-color-gray-400);
    border-radius: var(--border-radius-s);
    background: transparent;
    color: var(--spectrum-global-color-gray-600);
  }
</style>
