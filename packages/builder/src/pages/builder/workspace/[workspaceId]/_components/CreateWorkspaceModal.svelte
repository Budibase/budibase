<script lang="ts">
  import { onMount } from "svelte"
  import { get } from "svelte/store"
  import {
    notifications,
    keepOpen,
    Input,
    ModalContent,
    Dropzone,
    Button,
  } from "@budibase/bbui"
  import { initialise, builderStore, reset } from "@/stores/builder"
  import { API } from "@/api"
  import { workspacesStore, auth } from "@/stores/portal"
  import { goto as gotoStore } from "@roxi/routify"
  import { createValidationStore } from "@budibase/frontend-core/src/utils/validation/yup"
  import * as workspaceValidation from "@budibase/frontend-core/src/utils/validation/yup/workspace"
  import { lowercase } from "@/helpers"
  import { sdk } from "@budibase/shared-core"
  import type { CreateWorkspaceResponse } from "@budibase/types"
  import { getErrorMessage } from "@/helpers/errors"

  interface Props {
    redirectOnCreate?: boolean
    onCreated?: (workspace: CreateWorkspaceResponse) => Promise<void>
  }

  let { redirectOnCreate = true, onCreated }: Props = $props()

  const goto = get(gotoStore)
  const validation = createValidationStore()
  const encryptionValidation = createValidationStore()
  let creating = $state(false)
  let importing = $state(false)
  let defaultAppName = $state("")
  let name = $state("")
  let file = $state<File>()
  let encryptionPassword = $state("")
  const encryptedFile = $derived(/\.enc.*\.tar\.gz$/.test(file?.name ?? ""))
  const slug = $derived(
    encodeURI(name.trim().toLowerCase().replace(/\s+/g, "-"))
  )
  const url = $derived(slug ? `/${slug}` : null)
  const appUrl = $derived(`${window.location.origin}/workspace${url ?? ""}`)

  onMount(() => {
    const firstName = $auth.user?.firstName
    const suffix = firstName?.toLowerCase().endsWith("s") ? "" : "s"
    defaultAppName = firstName
      ? `${firstName}${suffix} workspace`
      : "My workspace"
    name = defaultAppName

    const workspaces = get(workspacesStore).apps
    workspaceValidation.name(validation, { workspaces })
    workspaceValidation.url(validation, { workspaces })
    encryptionValidation.addValidatorType("encryptionPassword", "text", true)
  })

  $effect(() => {
    validation.check({ name, url: slug })
  })

  $effect(() => {
    encryptionValidation.check({ encryptionPassword })
  })

  async function createNewApp() {
    creating = true

    try {
      const data = new FormData()
      data.append("name", name.trim())
      if (url) {
        data.append("url", url.trim())
      }

      if (importing && file) {
        data.append("useTemplate", "true")
        data.append("fileToImport", file)
        if (encryptionPassword.trim()) {
          data.append("encryptionPassword", encryptionPassword.trim())
        }
      }

      const createdApp = await API.createApp(data)

      if (!redirectOnCreate) {
        await onCreated?.(createdApp)
        return
      }

      reset()

      const pkg = await API.fetchAppPackage(createdApp.instance._id)

      builderStore.appCreated(true)

      await initialise(pkg)

      if (!sdk.users.isBuilder($auth.user, createdApp?.appId)) {
        // Refresh for access to created applications
        await auth.getSelf()
      }
      goto(`/builder/workspace/${createdApp.instance._id}/home`)
    } catch (error) {
      creating = false
      builderStore.appCreated(false)
      throw error
    }
  }

  let currentStep = $state<"config" | "password">("config")
  const stepConfig = $derived({
    config: {
      title: `Create your workspace`,
      confirmText: `Create workspace`,
      onConfirm: async () => {
        if (encryptedFile) {
          currentStep = "password"
          return keepOpen
        } else {
          try {
            await createNewApp()
          } catch (error) {
            notifications.error(
              `Error creating workspace - ${getErrorMessage(error)}`
            )
          }
        }
      },
      isValid: $validation.valid && (!importing || !!file),
    },
    password: {
      title: "Provide the export password",
      confirmText: `Import workspace`,
      onConfirm: async () => {
        try {
          await createNewApp()
        } catch (error) {
          const detail = getErrorMessage(error)
          let message = `Error creating workspace`
          if (detail) {
            message += `: ${lowercase(detail)}`
          }
          notifications.error(message)
          return keepOpen
        }
      },
      isValid: $encryptionValidation.valid,
    },
  })

  function onDropFile(e: CustomEvent<File[]>) {
    file = e.detail?.[0]
    $validation.touched.file = true
  }
</script>

<ModalContent
  size="M"
  title={stepConfig[currentStep].title}
  confirmText={stepConfig[currentStep].confirmText}
  onConfirm={stepConfig[currentStep].onConfirm}
  disabled={!stepConfig[currentStep].isValid}
  showCancelButton={false}
>
  {#if currentStep === "config"}
    <div class="modal-content">
      <Input
        autofocus={true}
        bind:value={name}
        disabled={creating}
        error={$validation.touched.name && $validation.errors.name}
        on:blur={() => ($validation.touched.name = true)}
        label="Name"
        placeholder={defaultAppName}
      />

      {#if url && !$validation.errors.url}
        <div class="app-server" title={appUrl}>
          {appUrl}
        </div>
      {/if}
    </div>
    {#if importing}
      <Dropzone
        error={$validation.touched.file && $validation.errors.file}
        gallery={false}
        label="Select workspace"
        value={file ? [file] : []}
        on:change={onDropFile}
      />
    {/if}
  {/if}
  {#if currentStep === "password"}
    <Input
      autofocus={true}
      label="Imported file password"
      type="password"
      bind:value={encryptionPassword}
      disabled={creating}
      on:blur={() => ($encryptionValidation.touched.encryptionPassword = true)}
      error={$encryptionValidation.touched.encryptionPassword &&
        $encryptionValidation.errors.encryptionPassword}
    />
  {/if}

  <div slot="footer">
    <Button
      secondary
      quiet
      disabled={creating}
      on:click={() => {
        importing = !importing
        if (!importing) {
          file = undefined
          encryptionPassword = ""
          currentStep = "config"
          $validation.touched.file = false
        }
      }}
    >
      {importing ? "Don't import workspace" : "Import workspace"}
    </Button>
  </div>
</ModalContent>

<style>
  .app-server {
    color: var(--spectrum-global-color-gray-600);
    margin-top: 10px;
    width: 100%;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .modal-content {
    overflow: hidden;
  }
</style>
