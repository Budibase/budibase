<script lang="ts">
  import { IconAvatar } from "@budibase/bbui"

  interface Props {
    text?: string
    iconSize?: "XS" | "S" | "M" | "L"
  }

  let { text = "", iconSize = "S" }: Props = $props()
</script>

<div class="scim-banner">
  <IconAvatar
    icon="arrows-clockwise"
    size={iconSize}
    background={"var(--spectrum-global-color-gray-500)"}
    tooltip="Synced from your AD"
  />
  {text}
</div>

<style>
  .scim-banner {
    display: flex;
    gap: var(--spacing-s);
  }
</style>
