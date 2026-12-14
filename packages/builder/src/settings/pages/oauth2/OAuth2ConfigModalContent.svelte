<script lang="ts">
  import EnvVariableInput from "@/components/portal/environment/EnvVariableInput.svelte"
  import { oauth2 } from "@/stores/builder"
  import type { OAuth2Config } from "@/types"
  import {
    Body,
    Divider,
    Heading,
    Input,
    keepOpen,
    Link,
    ModalContent,
    notifications,
    Select,
  } from "@budibase/bbui"
  import type { InsertOAuth2ConfigRequest } from "@budibase/types"
  import {
    OAuth2CredentialsMethod,
    OAuth2GrantType,
    PASSWORD_REPLACEMENT,
  } from "@budibase/types"
  import { untrack } from "svelte"
  import type { ZodType } from "zod"
  import { z } from "zod"

  interface Props {
    config?: OAuth2Config
  }

  let { config = undefined }: Props = $props()

  // An editable copy of the config the form opened with. bbui Modal mounts a
  // fresh form each time it opens
  let data = $state<Partial<OAuth2Config>>(
    untrack(() => ({
      ...config,
      grantType: config?.grantType ?? OAuth2GrantType.CLIENT_CREDENTIALS,
      audience: config?.audience ?? "",
    }))
  )
  let errors = $state<Record<string, string>>({})
  let hasBeenSubmitted = $state(false)

  const isCreation = $derived(!config)
  const title = $derived(
    isCreation ? "Create new OAuth2 connection" : "Edit OAuth2 connection"
  )

  // Set by the secret the form opened with, so typing a new secret doesn't
  // change it
  const isProtectedPassword = $derived(
    config?.clientSecret === PASSWORD_REPLACEMENT ||
      config?.clientSecret.match(/{{\s*env\.[^\s]+\s*}}/)
  )

  const methods = [
    {
      label: "Basic",
      value: OAuth2CredentialsMethod.HEADER,
    },
    {
      label: "POST",
      value: OAuth2CredentialsMethod.BODY,
    },
  ]

  const requiredString = (errorMessage: string) =>
    z
      .string({
        error: issue => (issue.input === undefined ? errorMessage : undefined),
      })
      .trim()
      .min(1, errorMessage)

  const validateConfig = (values: Partial<OAuth2Config>) => {
    const validator = z.object({
      name: requiredString("Name is required.").refine(
        val =>
          !$oauth2.configs
            .filter(c => c._id !== values._id)
            .map(c => c.name.toLowerCase())
            .includes(val.toLowerCase()),
        {
          message: "This name is already taken.",
        }
      ),
      url: requiredString("Url is required.").url(),
      clientId: requiredString("Client ID is required."),
      clientSecret: requiredString("Client secret is required."),
      method: z.nativeEnum(OAuth2CredentialsMethod, {
        message: "Authentication method is required.",
      }),
      grantType: z.nativeEnum(OAuth2GrantType, {
        message: "Grant type is required.",
      }),
      scope: z
        .string()
        .transform(s => s || undefined)
        .optional(),
      audience: z
        .string()
        .transform(s => s || undefined)
        .optional(),
    }) satisfies ZodType<InsertOAuth2ConfigRequest>

    const validationResult = validator.safeParse(values)
    errors = {}
    if (!validationResult.success) {
      const flattened = validationResult.error.flatten()
      errors = Object.entries(flattened.fieldErrors).reduce<
        Record<string, string>
      >((acc, [field, fieldErrors]) => {
        if (fieldErrors?.[0]) {
          acc[field] = fieldErrors[0]
        }
        return acc
      }, {})
    }

    return validationResult
  }

  // After the first save, errors follow every change to the form. The configs
  // store isn't tracked: a successful create refetches it while the modal is
  // still closing, which would flag the new config's own name as taken
  $effect.pre(() => {
    if (!hasBeenSubmitted) {
      return
    }
    const values = $state.snapshot(data)
    untrack(() => validateConfig(values))
  })

  const saveOAuth2Config = async () => {
    hasBeenSubmitted = true
    const validationResult = validateConfig(data)
    if (validationResult.error) {
      return keepOpen
    }

    const { data: configData } = validationResult
    try {
      const connectionValidation = await oauth2.validate({
        _id: config?._id,
        url: configData.url,
        clientId: configData.clientId,
        clientSecret: configData.clientSecret,
        method: configData.method,
        grantType: configData.grantType,
        scope: configData.scope,
        audience: configData.audience,
      })
      if (!connectionValidation.valid) {
        let message = "Connection settings could not be validated"
        if (connectionValidation.message) {
          message += `: ${connectionValidation.message}`
        }
        notifications.error(message)
        return keepOpen
      }

      if (!config) {
        await oauth2.create(configData)
        notifications.success("Settings created.")
      } else {
        await oauth2.edit({
          ...configData,
          _id: config._id,
          _rev: config._rev,
        })
        notifications.success("Settings saved.")
      }
    } catch (e) {
      // API errors are plain objects with a message, not Error instances
      const message =
        typeof e === "object" && e && "message" in e ? e.message : undefined
      notifications.error(`Failed to save config - ${message}`)
      return keepOpen
    }
  }
</script>

<ModalContent onConfirm={saveOAuth2Config} size="M">
  <Heading size="S">{title}</Heading>

  <Body size="S">
    The OAuth 2 authentication below uses the Client Credentials (machine to
    machine) grant type. <Link
      href="https://docs.budibase.com/docs/rest-oauth2"
      target="_blank"
      size="M">Learn more</Link
    >
  </Body>
  <Divider noGrid noMargin />
  <Input
    label="Name*"
    placeholder="Type here..."
    bind:value={data.name}
    error={errors.name}
  />
  <Select
    label="Authentication method*"
    options={methods}
    getOptionLabel={o => o.label}
    getOptionValue={o => o.value}
    bind:value={data.method}
    error={errors.method}
  />
  <div class="field-info">
    <Body size="XS" color="var(--spectrum-global-color-gray-700)">
      Basic will use the Authorisation Bearer header for each connection, while
      POST will include the credentials in the body of the request under the
      access_token property.
    </Body>
  </div>

  <Select
    label="Grant type*"
    options={[
      {
        label: "Client credentials",
        value: OAuth2GrantType.CLIENT_CREDENTIALS,
      },
    ]}
    bind:value={data.grantType}
    error={errors.grantType}
    disabled
  />
  <div class="field-info">
    <Body size="XS" color="var(--spectrum-global-color-gray-700)">
      Only client credentials mode is supported currently.
    </Body>
  </div>
  <Input
    label="Service URL*"
    placeholder="E.g. www.google.com"
    bind:value={data.url}
    error={errors.url}
  />
  <div class="field-info">
    <Body size="XS" color="var(--spectrum-global-color-gray-700)">
      The location where the flow sends the credentials. This field should be a
      full URL.
    </Body>
  </div>
  <EnvVariableInput
    label="Client ID*"
    placeholder="Type here..."
    bind:value={data.clientId}
    error={errors.clientId}
  />
  <EnvVariableInput
    type={!isProtectedPassword ? "password" : "text"}
    label="Client secret*"
    placeholder="Type here..."
    bind:value={data.clientSecret}
    error={errors.clientSecret}
  />
  <Input
    label="Scope"
    placeholder="Space-separated scopes (optional)"
    bind:value={data.scope}
    error={errors.scope}
  />
  <Input
    label="Audience"
    placeholder="E.g. bbdemo, https://api.myapp.com"
    bind:value={data.audience}
    error={errors.audience}
  />
  <div class="field-info">
    <Body size="XS" color="var(--spectrum-global-color-gray-700)">
      The intended recipient of the token. Required by some providers like
      Auth0.
    </Body>
  </div>
</ModalContent>

<style>
  .field-info {
    margin-top: calc(var(--spacing-xl) * -1 + var(--spacing-s));
  }
</style>
