<script lang="ts">
  import { onMount } from "svelte"
  import {
    ModalContent,
    keepOpen,
    Body,
    notifications,
    CopyInput,
  } from "@budibase/bbui"
  import { auth } from "@/stores/portal"

  let apiKey = $state<string>()

  async function generateAPIKey() {
    try {
      apiKey = await auth.generateAPIKey()
      notifications.success("New API key generated")
    } catch {
      notifications.error("Unable to generate new API key")
    }

    return keepOpen
  }

  onMount(async () => {
    try {
      apiKey = await auth.fetchAPIKey()
    } catch {
      notifications.error("Unable to fetch API key")
    }
  })
</script>

<ModalContent
  title="API Key"
  showSecondaryButton
  secondaryButtonText="Regenerate key"
  secondaryAction={generateAPIKey}
  showCancelButton={false}
  confirmText="Close"
>
  <Body size="S">Your API key for accessing the Budibase public API:</Body>
  <CopyInput value={apiKey} />
</ModalContent>
