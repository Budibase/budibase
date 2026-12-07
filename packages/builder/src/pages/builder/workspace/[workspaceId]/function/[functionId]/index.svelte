<script lang="ts" module>
  import type { FunctionResponse } from "@budibase/types"
  import { writable } from "svelte/store"

  interface BuildRequest {
    revision?: string
    promise: Promise<FunctionResponse>
  }

  const buildRequests = writable(new Map<string, BuildRequest>())
</script>

<script lang="ts">
  import { functionsAvailable } from "@/stores/builder/functionsAvailability"
  import FunctionTrustNotice from "../FunctionTrustNotice.svelte"
  import TopBar from "@/components/common/TopBar.svelte"
  import { getErrorMessage } from "@/helpers/errors"
  import { builderStore } from "@/stores/builder"
  import { functionStore, toCapabilityInputs } from "@/stores/builder/functions"
  import { auth } from "@/stores/portal"
  import {
    Body,
    Button,
    Heading,
    Icon,
    notifications,
    ProgressCircle,
  } from "@budibase/bbui"
  import { Utils } from "@budibase/frontend-core"
  import type {
    FunctionBuildDiagnostic,
    FunctionInputDefinition,
    FunctionQueryCapabilityInput,
  } from "@budibase/types"
  import { params } from "@roxi/routify"
  import { debounce } from "lodash"
  import { onDestroy } from "svelte"
  import { createSaveCoordinator } from "../../saveCoordinator"
  import FunctionCodeEditor from "../FunctionCodeEditor.svelte"
  import FunctionInputsEditor from "../FunctionInputsEditor.svelte"
  import FunctionLogs from "../FunctionLogs.svelte"
  import FunctionQueryEditor from "../FunctionQueryEditor.svelte"
  import { canManageFunctions } from "../permissions"
  import { getFunctionEditorCapabilities } from "../functionCompletions"

  let fn: FunctionResponse | undefined
  let loading = true
  let error = ""
  let currentLoad: Promise<FunctionResponse> | undefined
  let source = ""
  let savedSource = ""
  let diagnostics: FunctionBuildDiagnostic[] = []
  let validating = false
  let validationFailed = false
  let preparingBuild: Promise<FunctionResponse> | undefined
  let buildSuccessTimeout: ReturnType<typeof setTimeout> | undefined
  let queriesDirty = false
  let inputsDirty = false
  let pendingInputSchema: FunctionInputDefinition[] | undefined
  let actionError = ""
  let validationRequest = 0
  let lastObservedSource = ""
  let pendingCapabilities: FunctionQueryCapabilityInput[] | undefined
  let destroyed = false
  let railTab: "Inputs" | "Queries" | "Logs" = "Queries"

  $params
  $: functionId = $params.functionId
  $: available = $functionsAvailable
  $: enabled = available && canManageFunctions($auth.user, $params.workspaceId)
  $: if (enabled && functionId && fn?._id === functionId && !loading) {
    builderStore.selectResource(functionId)
  }
  $: sourceDirty = !!fn && source !== savedSource
  $: draftDirty = sourceDirty || queriesDirty || inputsDirty
  $: activeBuild = $buildRequests.get(functionId)
  $: buildingHere =
    !!activeBuild || (!!currentLoad && preparingBuild === currentLoad)
  $: buildDisabled =
    !fn ||
    buildingHere ||
    queriesDirty ||
    inputsDirty ||
    (!sourceDirty && fn.readiness === "ready")
  $: displayedReadiness = draftDirty ? "build_required" : fn?.readiness
  $: showBuildSpinner = !!activeBuild
  $: showBuildRetry = !buildingHere && displayedReadiness === "build_failed"
  $: showBuildSuccess =
    displayedReadiness === "ready" && buildSuccessTimeout !== undefined
  $: editorCapabilities = getFunctionEditorCapabilities({
    capabilities: fn?.capabilities || [],
    catalog: $functionStore.queryCatalog,
  })

  const clearBuildSuccess = () => {
    clearTimeout(buildSuccessTimeout)
    buildSuccessTimeout = undefined
  }

  const clearPreviewValidation = () => {
    validationRequest += 1
    validating = false
    validationFailed = false
  }

  const debouncedValidate = Utils.debounce(
    async (
      value: string,
      functionToValidate: FunctionResponse,
      request: number
    ) => {
      if (request !== validationRequest) {
        return
      }
      try {
        const response = await functionStore.compile({
          functionId: functionToValidate._id,
          name: functionToValidate.name,
          source: value,
          inputSchema: functionToValidate.inputSchema,
          capabilities: toCapabilityInputs(functionToValidate),
        })
        if (request === validationRequest) {
          diagnostics = response.diagnostics
        }
      } catch (validationError) {
        if (request === validationRequest) {
          validationFailed = true
          actionError =
            getErrorMessage(validationError) || "Unable to validate Function"
        }
      } finally {
        if (request === validationRequest) {
          validating = false
        }
      }
    },
    500
  )

  const validate = (value: string) => {
    if (!fn) {
      return
    }
    const request = ++validationRequest
    validating = true
    if (validationFailed) {
      actionError = ""
    }
    validationFailed = false
    debouncedValidate(value, fn, request)
  }

  const validateChangedSource = (value: string, id: string) => {
    if (value !== lastObservedSource) {
      lastObservedSource = value
      validate(value)
      if (value !== savedSource) {
        debouncedSave(id)
      } else {
        debouncedSave.cancel()
      }
    }
  }

  $: if (fn) {
    validateChangedSource(source, fn._id)
  }

  const fetchFunction = async (id: string): Promise<FunctionResponse> => {
    const [loadedFunction] = await Promise.all([
      functionStore.fetchOne(id),
      functionStore.fetchQueryCatalog(),
    ])
    return loadedFunction
  }

  const load = async (id: string) => {
    const buildAtLoad = $buildRequests.get(id)
    fn = undefined
    clearBuildSuccess()
    debouncedSave.cancel()
    pendingCapabilities = undefined
    queriesDirty = false
    inputsDirty = false
    pendingInputSchema = undefined
    loading = true
    error = ""
    actionError = ""
    const pendingLoad = fetchFunction(id)
    currentLoad = pendingLoad
    let loadedFunction: FunctionResponse | undefined
    let loadError = ""
    try {
      loadedFunction = await pendingLoad
    } catch (caughtError) {
      loadError = getErrorMessage(caughtError) || "Unable to load Function"
    }
    if (currentLoad !== pendingLoad) {
      return
    }
    fn = loadedFunction
    if (loadedFunction) {
      lastObservedSource = loadedFunction.source
      source = loadedFunction.source
      savedSource = loadedFunction.source
      diagnostics =
        loadedFunction.readiness === "build_failed"
          ? loadedFunction.lastBuild?.diagnostics || []
          : []
      validate(source)
      const pendingBuild = $buildRequests.get(id) ?? buildAtLoad
      if (pendingBuild) {
        void observeBuild(pendingLoad, pendingBuild)
      }
    }
    error = loadError
    loading = false
  }

  const saveCapabilities = async (
    capabilities: FunctionQueryCapabilityInput[]
  ) => {
    if (!fn || fn._id !== functionId) {
      throw new Error("Function is no longer selected")
    }
    const id = fn._id
    debouncedSave.cancel()
    pendingCapabilities = capabilities
    if (!(await saveDraft(id))) {
      throw new Error(actionError || "Unable to save linked queries")
    }
    if (!destroyed && enabled && functionId === id) {
      validate(source)
      notifications.success("Linked queries saved")
    }
  }

  const saveInputSchema = async (inputSchema: FunctionInputDefinition[]) => {
    if (!fn || fn._id !== functionId) {
      throw new Error("Function is no longer selected")
    }
    const id = fn._id
    debouncedSave.cancel()
    pendingInputSchema = inputSchema
    if (!(await saveDraft(id))) {
      throw new Error(actionError || "Unable to save inputs")
    }
    if (!destroyed && enabled && functionId === id) {
      validate(source)
      notifications.success("Inputs saved")
    }
  }

  const savingFunctions = new Set<string>()

  const persistDraft = async (id: string): Promise<boolean> => {
    if (fn?._id !== id || functionId !== id) {
      return false
    }
    const loadAtSave = currentLoad
    const buildRequest = $buildRequests.get(id)
    if (buildRequest) {
      // A build writes a new revision. Save edits against that revision once it returns.
      const builtFunction = await buildRequest.promise.catch(() => undefined)
      if (currentLoad !== loadAtSave && !destroyed) {
        return false
      }
      if (
        builtFunction &&
        fn?._id === id &&
        fn._rev === buildRequest.revision
      ) {
        fn = builtFunction
      }
    }
    const functionToSave = fn
    if (!functionToSave?._rev || functionToSave._id !== functionId) {
      return false
    }
    const isCurrentFunction = () =>
      fn?._id === functionToSave._id && functionId === functionToSave._id
    const capabilitiesToSave = pendingCapabilities
    const inputSchemaToSave = pendingInputSchema
    if (source === savedSource && !capabilitiesToSave && !inputSchemaToSave) {
      return true
    }
    const sourceToSave = source
    savingFunctions.add(id)
    if (!validationFailed) {
      actionError = ""
    }
    try {
      const savedFunction = await functionStore.save(functionToSave, {
        _rev: functionToSave._rev,
        name: functionToSave.name,
        source: sourceToSave,
        inputSchema: inputSchemaToSave || functionToSave.inputSchema,
        capabilities: capabilitiesToSave || toCapabilityInputs(functionToSave),
      })
      if (!isCurrentFunction()) {
        return true
      }
      fn = savedFunction
      if (!destroyed && currentLoad !== loadAtSave && source === savedSource) {
        lastObservedSource = sourceToSave
        source = sourceToSave
        validate(sourceToSave)
      }
      savedSource = sourceToSave
      if (pendingInputSchema === inputSchemaToSave) {
        pendingInputSchema = undefined
      }
      if (pendingCapabilities === capabilitiesToSave) {
        pendingCapabilities = undefined
      }
      if (source !== sourceToSave && !destroyed) {
        void saveDraft(id)
      }
      return true
    } catch (saveError) {
      if (!isCurrentFunction()) {
        return false
      }
      actionError = getErrorMessage(saveError) || "Unable to save Function"
      if (pendingInputSchema === inputSchemaToSave) {
        pendingInputSchema = undefined
      }
      if (pendingCapabilities === capabilitiesToSave) {
        pendingCapabilities = undefined
      }
      return false
    } finally {
      savingFunctions.delete(id)
    }
  }

  const saveCoordinators = new Map<
    string,
    ReturnType<typeof createSaveCoordinator>
  >()
  const saveDraft = (id: string) => {
    let coordinator = saveCoordinators.get(id)
    if (!coordinator) {
      coordinator = createSaveCoordinator(() => persistDraft(id))
      saveCoordinators.set(id, coordinator)
    }
    return coordinator.save()
  }
  const debouncedSave = debounce(saveDraft, 500)

  const observeBuild = async (
    load: Promise<FunctionResponse>,
    request: BuildRequest
  ) => {
    try {
      const builtFunction = await request.promise
      if (
        currentLoad !== load ||
        fn?._id !== builtFunction._id ||
        (fn._rev !== request.revision && fn._rev !== builtFunction._rev)
      ) {
        return
      }
      fn = builtFunction
      if (source !== builtFunction.source) {
        return
      }
      diagnostics = fn.lastBuild?.diagnostics || []
      if (fn.readiness === "ready") {
        buildSuccessTimeout = setTimeout(() => {
          buildSuccessTimeout = undefined
        }, 4000)
      } else {
        notifications.error("Function build failed")
      }
    } catch (buildError) {
      if (currentLoad === load) {
        actionError = getErrorMessage(buildError) || "Unable to build Function"
      }
    }
  }

  const build = async () => {
    if (!fn || !currentLoad || buildDisabled) {
      return
    }
    const id = fn._id
    const loadAtBuild = currentLoad
    preparingBuild = loadAtBuild
    clearBuildSuccess()
    clearPreviewValidation()
    debouncedSave.cancel()
    actionError = ""
    try {
      const saved = await saveDraft(id)
      if (
        !saved ||
        currentLoad !== loadAtBuild ||
        !fn ||
        $buildRequests.has(id) ||
        source !== savedSource ||
        queriesDirty ||
        inputsDirty
      ) {
        return
      }

      clearPreviewValidation()
      const request = { revision: fn._rev, promise: functionStore.build(fn) }
      buildRequests.update(requests => requests.set(id, request))
      try {
        await observeBuild(loadAtBuild, request)
      } finally {
        buildRequests.update(requests => {
          requests.delete(id)
          return requests
        })
      }
    } catch (buildError) {
      if (currentLoad === loadAtBuild) {
        actionError = getErrorMessage(buildError) || "Unable to build Function"
      }
    } finally {
      if (preparingBuild === loadAtBuild) {
        preparingBuild = undefined
      }
    }
  }

  $: if (enabled && functionId) {
    void load(functionId)
  } else {
    currentLoad = undefined
    fn = undefined
    loading = false
  }

  onDestroy(() => {
    currentLoad = undefined
    destroyed = true
    validationRequest += 1
    clearBuildSuccess()
    debouncedSave.cancel()
    if (fn && (source !== savedSource || savingFunctions.has(fn._id))) {
      void saveDraft(fn._id)
    }
  })
</script>

<div class="wrapper">
  <TopBar
    breadcrumbs={[
      { text: "Functions", url: "../../home?type=function", tag: "Alpha" },
      { text: fn?.name || "Function" },
    ]}
    icon="function"
  />

  <div class="function-page">
    {#if !enabled}
      <div class="state" data-testid="function-permission-state">
        <Icon name="lock" size="L" />
        <Heading size="S">
          {available
            ? "You don't have permission to manage Functions"
            : "Functions are not available"}
        </Heading>
      </div>
    {:else if loading}
      <div class="state" data-testid="function-loading-state">
        <ProgressCircle size="M" />
        <Body size="S">Loading Function...</Body>
      </div>
    {:else if error || !fn}
      <div class="state" data-testid="function-error-state">
        <Icon name="warning-circle" size="L" />
        <Heading size="S">Unable to load Function</Heading>
        {#if error}
          <Body size="S" color="var(--spectrum-global-color-gray-600)"
            >{error}</Body
          >
        {/if}
        <Button secondary on:click={() => load(functionId)}>Retry</Button>
      </div>
    {:else}
      <div class="function-content">
        <main class="code-pane">
          <div class="code-header">
            <Body size="S" weight="500">Code</Body>
            <div
              class="code-actions"
              class:build-in-progress={buildingHere}
              class:build-succeeded={showBuildSuccess}
              aria-live="polite"
              aria-atomic="true"
            >
              <Button
                cta={!showBuildRetry}
                warning={showBuildRetry}
                size="M"
                disabled={buildDisabled}
                on:click={build}
              >
                <span class="build-button-label">
                  {#if showBuildSpinner}
                    <Icon
                      name="spinner-gap"
                      size="S"
                      color="currentColor"
                      hidden
                    />
                    Building...
                  {:else if buildingHere}
                    Preparing...
                  {:else if showBuildSuccess}
                    <Icon
                      name="check-circle"
                      size="S"
                      weight="fill"
                      color="currentColor"
                      hidden
                    />
                    Build succeeded
                  {:else if showBuildRetry}
                    Retry build
                  {:else}
                    Build function
                  {/if}
                </span>
              </Button>
            </div>
          </div>

          {#if actionError}
            <div class="action-error" role="alert">
              <Icon name="warning-circle" size="S" />
              <span>{actionError}</span>
              <Button secondary size="S" on:click={() => load(functionId)}
                >Reload saved revision</Button
              >
            </div>
          {/if}
          <div class="editor-shell">
            <div class="editor-body">
              <FunctionCodeEditor
                bind:value={source}
                capabilities={editorCapabilities}
                inputSchema={fn.inputSchema}
                {diagnostics}
              />
            </div>
            <div class="editor-footer">
              <div class="footer-status">
                <span class:inactive={validating}>TypeScript</span>
                <span class="checking-label" class:inactive={!validating}>
                  Checking...
                </span>
              </div>
              <div class="footer-actions">
                <span class="save-status">Changes save automatically</span>
                <FunctionTrustNotice />
              </div>
            </div>
          </div>
          {#if diagnostics.length}
            <div class="diagnostics" aria-label="Function diagnostics">
              {#each diagnostics as diagnostic}
                <div class="diagnostic">
                  <code>{diagnostic.code}</code>
                  {#if diagnostic.line}
                    <span
                      >Line {diagnostic.line}{diagnostic.column
                        ? `:${diagnostic.column}`
                        : ""}</span
                    >
                  {/if}
                  <span>{diagnostic.message}</span>
                </div>
              {/each}
            </div>
          {/if}
        </main>

        <aside class="settings-rail" aria-label="Function settings">
          <div class="rail-tabs" role="tablist" aria-label="Function settings">
            <button
              type="button"
              role="tab"
              id="function-inputs-tab"
              aria-selected={railTab === "Inputs"}
              aria-controls="function-settings-panel"
              class:active={railTab === "Inputs"}
              onclick={() => (railTab = "Inputs")}>Inputs</button
            >
            <button
              type="button"
              role="tab"
              id="function-queries-tab"
              aria-selected={railTab === "Queries"}
              aria-controls="function-settings-panel"
              class:active={railTab === "Queries"}
              onclick={() => (railTab = "Queries")}>Queries</button
            >
            <button
              type="button"
              role="tab"
              id="function-logs-tab"
              aria-selected={railTab === "Logs"}
              aria-controls="function-settings-panel"
              class:active={railTab === "Logs"}
              onclick={() => (railTab = "Logs")}>Logs</button
            >
          </div>
          <div
            class="rail-content"
            role="tabpanel"
            id="function-settings-panel"
            aria-labelledby={`function-${railTab.toLowerCase()}-tab`}
          >
            <div hidden={railTab !== "Inputs"}>
              <FunctionInputsEditor
                inputSchema={fn.inputSchema}
                onSave={saveInputSchema}
                onDirtyChange={dirty => (inputsDirty = dirty)}
              />
            </div>
            <div hidden={railTab !== "Queries"}>
              <FunctionQueryEditor
                capabilities={fn.capabilities}
                catalog={$functionStore.queryCatalog}
                catalogLoading={$functionStore.catalogLoading}
                catalogError={$functionStore.catalogError}
                onRetry={() => functionStore.fetchQueryCatalog()}
                onSave={saveCapabilities}
                onDirtyChange={dirty => (queriesDirty = dirty)}
              />
            </div>
            {#if railTab === "Logs"}
              <FunctionLogs functionId={fn._id} compact />
            {/if}
          </div>
        </aside>
      </div>
    {/if}
  </div>
</div>

<style>
  .wrapper,
  .function-page,
  .code-pane,
  .settings-rail {
    display: flex;
    min-height: 0;
    flex-direction: column;
  }
  .wrapper,
  .function-page {
    height: 100%;
  }
  .function-page {
    flex: 1;
    overflow: hidden;
    background: var(--background);
  }
  .function-content {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 360px;
    min-height: 0;
    flex: 1;
  }
  .code-pane {
    min-width: 0;
    gap: 10px;
    padding: 10px 12px 12px;
  }
  .code-header,
  .code-actions,
  .action-error,
  .diagnostic {
    display: flex;
    align-items: center;
    gap: var(--spacing-s);
  }
  .code-header {
    flex-wrap: wrap;
    justify-content: space-between;
    min-height: 30px;
  }
  .code-actions {
    margin-inline-start: auto;
  }
  .code-actions.build-in-progress {
    --build-button-feedback-color: var(
      --spectrum-button-cta-m-background-color,
      var(--spectrum-semantic-cta-color-background-default)
    );
  }
  .code-actions.build-succeeded {
    --build-button-feedback-color: var(
      --spectrum-semantic-positive-color-background
    );
  }
  .code-actions.build-in-progress,
  .code-actions.build-succeeded {
    --spectrum-button-cta-m-background-color-disabled: var(
      --build-button-feedback-color
    );
    --spectrum-button-cta-m-border-color-disabled: var(
      --build-button-feedback-color
    );
    --spectrum-button-cta-m-text-color-disabled: var(
      --spectrum-button-cta-m-text-color,
      var(--spectrum-global-color-static-white)
    );
  }
  .build-button-label {
    display: flex;
    align-items: center;
    gap: var(--spacing-xs);
  }
  @media (prefers-reduced-motion: no-preference) {
    .build-button-label :global(.ph-spinner-gap) {
      animation: build-spinner 1s linear infinite;
    }
  }
  @keyframes build-spinner {
    to {
      transform: rotate(360deg);
    }
  }
  .editor-shell {
    display: flex;
    min-height: 0;
    flex: 1;
    flex-direction: column;
    overflow: hidden;
    border: 1px solid var(--spectrum-global-color-gray-200);
    border-radius: 6px;
    background: var(--spectrum-global-color-gray-100);
  }
  .editor-body {
    min-height: 0;
    flex: 1;
  }
  .editor-body :global(.function-code-editor) {
    min-height: 100%;
    border: 0;
    border-radius: 0;
  }
  .editor-footer {
    position: relative;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    column-gap: var(--spacing-s);
    min-height: 34px;
    padding: 0 var(--spacing-m);
    border-top: 1px solid var(--spectrum-global-color-gray-200);
    color: var(--spectrum-global-color-gray-700);
    font-size: 12px;
  }
  .footer-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    align-items: center;
    column-gap: var(--spacing-s);
    margin-inline-start: auto;
  }
  .footer-status {
    display: grid;
    align-items: center;
  }
  .footer-status > * {
    grid-area: 1 / 1;
  }
  .footer-status > .inactive {
    visibility: hidden;
  }
  @media (prefers-reduced-motion: no-preference) and (forced-colors: none) {
    @supports (background-clip: text) {
      .checking-label:not(.inactive) {
        background-image: linear-gradient(
          105deg,
          var(--spectrum-global-color-gray-700) 40%,
          var(--spectrum-global-color-gray-900) 50%,
          var(--spectrum-global-color-gray-700) 60%
        );
        background-size: 220% 100%;
        background-clip: text;
        color: transparent;
        animation: checking-glimmer 1.2s linear infinite;
      }
    }
  }
  @keyframes checking-glimmer {
    from {
      background-position: 100% 50%;
    }
    to {
      background-position: 0% 50%;
    }
  }
  .save-status {
    text-align: end;
  }
  .settings-rail {
    min-width: 0;
    border-left: 1px solid var(--spectrum-global-color-gray-200);
  }
  .rail-tabs {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 40px;
    padding: 2px 12px;
    border-bottom: 1px solid var(--spectrum-global-color-gray-200);
  }
  .rail-tabs button {
    padding: 4px 8px;
    border: 0;
    border-radius: 6px;
    background: transparent;
    color: var(--spectrum-global-color-gray-700);
    cursor: pointer;
    font-size: 13px;
    font-weight: 500;
  }
  .rail-tabs button.active {
    background: var(--spectrum-global-color-gray-200);
    color: var(--spectrum-global-color-gray-900);
  }
  .rail-content {
    min-height: 0;
    flex: 1;
    overflow: auto;
    padding: 20px 12px;
  }
  .action-error {
    padding: var(--spacing-m);
    border: 1px solid var(--spectrum-global-color-red-400);
    border-radius: var(--radius-m);
    color: var(--spectrum-global-color-red-700);
  }
  .action-error span {
    flex: 1;
  }
  .diagnostics {
    max-height: 150px;
    overflow: auto;
    padding: var(--spacing-m);
    border: 1px solid var(--spectrum-global-color-red-300);
    border-radius: var(--radius-m);
    background: var(--spectrum-global-color-red-100);
  }
  .diagnostic {
    align-items: flex-start;
    color: var(--spectrum-global-color-red-800);
    font-size: 12px;
  }
  .state {
    display: flex;
    min-height: 320px;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--spacing-s);
    text-align: center;
  }
  @media (max-width: 900px) {
    .function-content {
      grid-template-columns: minmax(0, 1fr) 300px;
    }
  }
</style>
