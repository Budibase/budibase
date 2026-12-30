<script lang="ts">
  import Layout from "@/pages/builder/auth/_layout.svelte"
</script>

<!-- Routify passes a scoped default slot to each layout. -->
<Layout let:scoped>
  <div data-scope={scoped}>Login page</div>
</Layout>
