<script lang="ts">
  import { Button, Modal } from "@budibase/bbui"
  import OAuth2ConfigModalContent from "./OAuth2ConfigModalContent.svelte"

  let modal = $state<Modal>()
</script>

<Button cta size="M" on:click={() => modal?.show()}>Add OAuth2</Button>
<Modal bind:this={modal}>
  <OAuth2ConfigModalContent />
</Modal>
