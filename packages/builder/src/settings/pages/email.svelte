<script lang="ts">
  import {
    Button,
    Label,
    notifications,
    Layout,
    Input,
    Select,
    Checkbox,
  } from "@budibase/bbui"
  import { admin } from "@/stores/portal/admin"
  import { API } from "@/api"
  import { onMount } from "svelte"
  import { fetchSmtp, newSmtpConfig } from "@/settings/pages/email/utils"
  import type { SMTPForm } from "@/settings/pages/email/types"

  let smtpConfig = $state<SMTPForm | null>(null)
  let requireAuth = $state(false)

  async function saveSmtp() {
    if (!smtpConfig) {
      return
    }
    // copy it so the sign in can be left out if it's not required
    const smtp = $state.snapshot(smtpConfig)
    const { auth: _auth, ...configWithoutAuth } = smtp.config
    // Save your SMTP config
    try {
      const savedConfig = await API.saveConfig({
        ...smtp,
        config: requireAuth ? smtp.config : configWithoutAuth,
      })
      smtpConfig._rev = savedConfig._rev
      smtpConfig._id = savedConfig._id
      await admin.getChecklist()
      notifications.success(`Settings saved`)
    } catch (error) {
      notifications.error(
        `Failed to save email settings, reason: ${getMessage(error)}`
      )
    }
  }

  async function deleteSmtp() {
    const { _id, _rev } = smtpConfig ?? {}
    if (!_id || !_rev) {
      return
    }
    // Delete the SMTP config
    try {
      await API.deleteConfig(_id, _rev)
      // as a load with nothing saved shows it
      smtpConfig = newSmtpConfig()
      requireAuth = true
      await admin.getChecklist()
      notifications.success(`Settings cleared`)
    } catch (error) {
      notifications.error(
        `Failed to clear email settings, reason: ${getMessage(error)}`
      )
    }
  }

  // API errors are plain { message } objects, not Error instances
  function getMessage(error: unknown) {
    if (error && typeof error === "object" && "message" in error) {
      return error.message || "Unknown"
    }
    return "Unknown"
  }

  onMount(async () => {
    const fetched = await fetchSmtp()
    smtpConfig = fetched?.smtpConfig ?? null
    requireAuth = fetched?.requireAuth ?? false
  })
</script>

<Layout noPadding gap="S">
  {#if smtpConfig}
    <Layout gap="XS" noPadding>
      <div class="form-row">
        <Label size="L">Host</Label>
        <Input bind:value={smtpConfig.config.host} />
      </div>
      <div class="form-row">
        <Label size="L">Security type</Label>
        <Select
          bind:value={smtpConfig.config.secure}
          options={[
            { label: "SSL/TLS", value: true },
            { label: "None/STARTTLS", value: false },
          ]}
        />
      </div>
      <div class="form-row">
        <Label size="L">Port</Label>
        <Input type="number" bind:value={smtpConfig.config.port} />
      </div>
      <div class="form-row">
        <Label
          size="L"
          tooltip="Used by system emails and SMTP automations that do not specify Send From. Your SMTP provider may restrict or rewrite this address."
        >
          Default from email address
        </Label>
        <Input type="email" bind:value={smtpConfig.config.from} />
      </div>
      <div class="form-row">
        <Label size="L">Require sign in</Label>
        <Checkbox bind:value={requireAuth} />
      </div>
      {#if requireAuth}
        <div class="form-row">
          <Label size="L">User</Label>
          <Input bind:value={smtpConfig.config.auth.user} />
        </div>
        <div class="form-row">
          <Label size="L">Password</Label>
          <Input type="password" bind:value={smtpConfig.config.auth.pass} />
        </div>
      {/if}
    </Layout>
    <div class="spectrum-ButtonGroup spectrum-Settings-buttonGroup">
      <Button cta on:click={saveSmtp}>Save</Button>
      <Button secondary on:click={deleteSmtp} disabled={!smtpConfig._id}>
        Clear
      </Button>
    </div>
  {/if}
</Layout>

<style>
  .form-row {
    display: grid;
    grid-template-columns: 200px 1fr;
    grid-gap: var(--spacing-l);
    align-items: center;
  }
  .spectrum-Settings-buttonGroup {
    gap: var(--spectrum-global-dimension-static-size-200);
    align-items: flex-end;
  }
</style>
