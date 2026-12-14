<script lang="ts">
  import { untrack } from "svelte"
  import kebabCase from "lodash/kebabCase"
  import {
    Body,
    Dropzone,
    Input,
    keepOpen,
    Layout,
    ModalContent,
    notifications,
    TextArea,
  } from "@budibase/bbui"
  import { isCustomRestTemplateId } from "@budibase/shared-core"
  import type { RestTemplate, UIFile } from "@budibase/types"
  import { restTemplates } from "@/stores/builder/restTemplates"

  interface Props {
    onUploaded?: (_template: RestTemplate) => Promise<void> | void
    onCancel?: () => void
    template?: RestTemplate
  }

  let {
    onUploaded = undefined,
    onCancel = undefined,
    template = undefined,
  }: Props = $props()

  // Editable copies. Callers remount the modal each time it opens.
  let name = $state(untrack(() => template?.name ?? ""))
  let description = $state(untrack(() => template?.description ?? ""))
  let file = $state<File>()
  let fileError = $state<string>()
  let nameError = $state<string>()

  let disabled = $derived(!name.trim() || (!template && !file))

  const handleFileChange = (
    event: CustomEvent<Array<UIFile | File | undefined>>
  ) => {
    const [nextFile] = event.detail
    file = nextFile instanceof File ? nextFile : undefined
    fileError = undefined
  }

  const handleTooManyFiles = () => {
    fileError = "Choose one OpenAPI schema."
  }

  const upload = async () => {
    if (disabled) {
      return keepOpen
    }

    if (!template) {
      if (!file) {
        return keepOpen
      }

      const extension = file.name.split(".").pop()?.toLowerCase()
      if (!extension || !["json", "yaml", "yml"].includes(extension)) {
        fileError = "Choose a JSON or YAML file."
        return keepOpen
      }
    }

    const nameSlug = kebabCase(name)
    if (!nameSlug) {
      nameError = "Name must contain letters or numbers."
      return keepOpen
    }
    if (
      restTemplates.templates.some(
        existing =>
          existing.custom &&
          existing.id !== template?.id &&
          kebabCase(existing.name) === nameSlug
      )
    ) {
      nameError = "A custom template with this name already exists."
      return keepOpen
    }

    const templateId = template?.id
    if (templateId && !isCustomRestTemplateId(templateId)) {
      notifications.error("Only imported OpenAPI specs can be updated")
      return keepOpen
    }

    let savedTemplate: RestTemplate | undefined
    try {
      if (templateId && isCustomRestTemplateId(templateId)) {
        savedTemplate = await restTemplates.updateCustom({
          restTemplateId: templateId,
          name: name.trim(),
          description: description.trim(),
        })
      } else {
        if (!file) {
          return keepOpen
        }
        savedTemplate = await restTemplates.uploadCustom({
          name: name.trim(),
          description: description.trim(),
          file,
        })
      }
      await onUploaded?.(savedTemplate)
      notifications.success(
        `${savedTemplate.name} template ${template ? "updated" : "imported"}`
      )
    } catch (error) {
      if (
        !template &&
        savedTemplate &&
        isCustomRestTemplateId(savedTemplate.id)
      ) {
        try {
          await restTemplates.deleteCustom(savedTemplate.id)
        } catch {
          // Keep the original upload/save error visible to the user.
        }
      }
      const message = error instanceof Error ? error.message : "Unknown error"
      notifications.error(
        `Error ${template ? "updating" : "importing"} template - ${message}`
      )
      return keepOpen
    }
  }
</script>

<ModalContent
  title={template ? "Update OpenAPI spec" : "Import OpenAPI spec"}
  confirmText={template ? "Update" : "Import"}
  size="M"
  {disabled}
  {onCancel}
  onConfirm={upload}
>
  <Body size="S">
    {template
      ? "Update the template details used when creating REST API connections."
      : "Upload an OpenAPI 2.0 or 3.0 schema to reuse it when creating REST API connections."}
  </Body>

  <Layout noPadding gap="S">
    <Input
      label="Name"
      placeholder="Template name"
      error={nameError}
      bind:value={name}
      on:change={() => (nameError = undefined)}
    />
    <TextArea
      label="Description"
      placeholder="Describe this API"
      bind:value={description}
    />
    {#if !template}
      <Dropzone
        gallery={false}
        label="OpenAPI schema"
        fileTags={["JSON", "YAML"]}
        extensions=".json,.yaml,.yml"
        maximum={1}
        error={fileError}
        {handleTooManyFiles}
        on:change={handleFileChange}
      />
    {/if}
  </Layout>
</ModalContent>
