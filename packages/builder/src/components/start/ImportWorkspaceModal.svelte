<script lang="ts">
  import { getErrorMessage } from "@/helpers/errors"
  import { API } from "@/api"
  import { initialise } from "@/stores/builder"
  import {
    Body,
    Dropzone,
    Input,
    Layout,
    ModalContent,
    notifications,
    Toggle,
  } from "@budibase/bbui"
  import { sdk } from "@budibase/shared-core"
  import type { ImportToUpdateWorkspaceRequest, UIFile } from "@budibase/types"

  interface Props {
    app: {
      appId: string
      name: string
    }
  }

  let { app }: Props = $props()
  let encrypted = $state(false)
  let password = $state("")
  let file = $state<File>()
  const disabled = $derived((encrypted && !password) || !file)

  const updateWorkspace = async () => {
    if (!file) {
      return
    }
    try {
      const body: ImportToUpdateWorkspaceRequest = {}
      if (encrypted) {
        body.encryptionPassword = password.trim()
      }
      const id = sdk.workspaces.getDevWorkspaceID(app.appId)
      const { partialImport } = await API.updateAppFromExport(id, body, file)
      const pkg = await API.fetchAppPackage(id)
      await initialise(pkg)

      if (partialImport) {
        notifications.send(
          "Workspace updated, but some table rows could not be confirmed as imported.",
          { type: "warning", icon: "warning", autoDismiss: false }
        )
      } else {
        notifications.success("Workspace updated successfully")
      }
    } catch (err) {
      const message = getErrorMessage(err)
      notifications.error(`Failed to update workspace - ${message}`)
    }
  }

  const onFileChange = (e: CustomEvent<(File | UIFile)[]>) => {
    const [selected] = e.detail
    file = selected instanceof File ? selected : undefined
    encrypted = file?.name.endsWith(".enc.tar.gz") ?? false
  }
</script>

<ModalContent
  title={`Update ${app.name}`}
  confirmText="Update"
  onConfirm={updateWorkspace}
  {disabled}
>
  <Body size="S">
    Updating a workspace using an export bundle will replace all tables,
    datasources, queries, screens and automations. It is recommended to perform
    a backup before running this operation.
  </Body>
  <Layout noPadding gap="XS">
    <Dropzone
      gallery={false}
      label={"Workspace export"}
      on:change={onFileChange}
    />
    <Toggle text="Encrypted" bind:value={encrypted} />
    {#if encrypted}
      <Input
        type="password"
        label="Password"
        placeholder="Type here..."
        bind:value={password}
      />
    {/if}
  </Layout>
</ModalContent>
