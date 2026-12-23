<script lang="ts">
  import {
    Body,
    keepOpen,
    Label,
    ActionButton,
    ModalContent,
    Multiselect,
    InputDropdown,
    Select,
    RadioGroup,
    PillInput,
    Layout,
    Icon,
    Avatar,
  } from "@budibase/bbui"
  import { API } from "@/api"
  import { groups } from "@/stores/portal/groups"
  import GlobalRoleSelect from "@/components/common/GlobalRoleSelect.svelte"
  import { licensing } from "@/stores/portal/licensing"
  import { admin } from "@/stores/portal/admin"
  import { organisation } from "@/stores/portal/organisation"
  import { roles } from "@/stores/builder"
  import { Constants, emailValidator } from "@budibase/frontend-core"
  import { capitalise } from "@/helpers"
  import { OnboardingType } from "@/constants"
  import { helpers } from "@budibase/shared-core"
  import { onDestroy } from "svelte"
  import {
    getAppRoleOptions,
    workspaceRoleLabel,
    workspaceRoleOptions,
  } from "../workspaceAccess"
  import type { UserInfo } from "@/types"
  import {
    getDefaultGroup,
    getGroupWorkspaceRole,
    type UserData as AddUsersData,
  } from "../workspaceInviteUtils"
  import type { StrippedUser, UserGroup } from "@budibase/types"
  import { generateTemporaryPassword } from "@/helpers/password"

  interface UserInput {
    email: string | null
    role: string | null
    password: string
    forceResetPassword: true
    error: string | undefined
  }

  interface OnboardingOption {
    label: string
    subtitle?: string
    value: string
    disabled: boolean
  }

  type EmailPickerKeydownEvent = CustomEvent<KeyboardEvent>

  type SuggestedUser = StrippedUser & {
    firstName?: string
    lastName?: string
  }

  interface Props {
    showOnboardingTypeModal: (
      addUsersData: AddUsersData,
      onboardingType?: string
    ) => void | typeof keepOpen | Promise<void | typeof keepOpen>
    workspaceOnly?: boolean
    workspaceId?: string
    useWorkspaceInviteModal?: boolean
    assignToWorkspace?: boolean
    inviteTitle?: string
    showGroupSelect?: boolean
    showInviteIcon?: boolean
  }

  let {
    showOnboardingTypeModal,
    workspaceOnly = false,
    workspaceId = "",
    useWorkspaceInviteModal = workspaceOnly,
    assignToWorkspace = workspaceOnly,
    inviteTitle = "Invite users to workspace",
    showGroupSelect = !useWorkspaceInviteModal,
    showInviteIcon = true,
  }: Props = $props()

  const createUserInput = (inputPassword: string): UserInput => ({
    email: "",
    role: Constants.BudibaseRoles.AppUser,
    password: inputPassword,
    forceResetPassword: true,
    error: undefined,
  })

  const password = generateTemporaryPassword({ policy: $admin.passwordPolicy })
  let userGroups = $state<string[]>([])
  let emailsInput = $state<string[]>([])
  let pendingEmailInput = $state("")
  let emailError = $state<string | undefined>()
  let suggestedUsers = $state<SuggestedUser[]>([])
  let isSearchingUsers = $state(false)
  let userSearchTimeout: ReturnType<typeof setTimeout> | undefined
  let userSearchId = 0
  let highlightedUserIndex = $state(-1)
  const maxItems = 15
  let selectedRole = $state(Constants.BudibaseRoles.AppUser)
  const endUserRoleOptions = $derived(getAppRoleOptions($roles))
  let endUserRole = $state(Constants.Roles.BASIC)
  let onboardingType = $state<string | null>(OnboardingType.EMAIL)

  let userData = $state<UserInput[]>([createUserInput(password)])
  const hasError = $derived(userData.some(x => x.error != null))
  const parsedEmails = $derived.by(() => {
    if (useWorkspaceInviteModal) {
      const pendingEmail = pendingEmailInput.trim()
      return emailsInput.length === 0 && emailValidator(pendingEmail) === true
        ? [pendingEmail]
        : emailsInput
    }
    return []
  })
  const userCount = $derived(
    ($licensing.userCount || 0) +
      (useWorkspaceInviteModal ? parsedEmails.length : userData.length)
  )
  const reached = $derived(licensing.usersLimitReached(userCount))
  const exceeded = $derived(licensing.usersLimitExceeded(userCount))
  const smtpConfigured = $derived(
    $admin.loaded && ($admin.cloud || !!$admin.checklist?.smtp?.checked)
  )
  const emailInviteDisabled = $derived($admin.loaded ? !smtpConfigured : false)
  const passwordInviteDisabled = $derived(!!$organisation.isSSOEnforced)
  const onboardingOptions = $derived<OnboardingOption[]>([
    {
      label: "Send email invites",
      subtitle: emailInviteDisabled ? "Requires SMTP setup" : undefined,
      value: OnboardingType.EMAIL,
      disabled: emailInviteDisabled,
    },
    {
      label: "Generate passwords for each user",
      value: OnboardingType.PASSWORD,
      disabled: passwordInviteDisabled,
    },
  ])
  $effect(() => {
    if (emailInviteDisabled && passwordInviteDisabled) {
      onboardingType = null
    } else if (emailInviteDisabled) {
      onboardingType = OnboardingType.PASSWORD
    } else if (passwordInviteDisabled) {
      onboardingType = OnboardingType.EMAIL
    } else if (!onboardingType) {
      onboardingType = OnboardingType.EMAIL
    }
  })

  const defaultGroup = $derived(
    $licensing.groupsEnabled && !userGroups.length
      ? getDefaultGroup($groups)
      : undefined
  )
  const defaultGroupRoleLabel = $derived.by(() => {
    if (!workspaceOnly || !defaultGroup || !workspaceId) {
      return
    }
    const roleId = getGroupWorkspaceRole({ group: defaultGroup, workspaceId })
    return roleId && workspaceRoleLabel({ roleId, roles: $roles })
  })
  const hasWorkspaceGroups = $derived(
    $licensing.groupsEnabled &&
      workspaceId &&
      $groups.some(group => getGroupWorkspaceRole({ group, workspaceId }))
  )
  const internalGroups = $derived<UserGroup[]>(
    ($groups || []).filter(g => !g?.scimInfo?.isSync)
  )

  function removeInput(idx: number) {
    userData = userData.filter((_input, i) => i !== idx)
  }
  function addNewInput() {
    userData = [
      ...userData,
      createUserInput(
        generateTemporaryPassword({ policy: $admin.passwordPolicy })
      ),
    ]
  }

  function validateInput(input: UserInput, index: number) {
    if (input.email) {
      input.email = input.email.trim()
    }
    const email = input.email
    if (email) {
      const res = emailValidator(email)
      if (res === true) {
        userData[index].error = undefined
      } else {
        userData[index].error = res
      }
    } else {
      userData[index].error = "Please enter an email address"
    }
    return userData[index].error == null
  }

  function validateWorkspaceEmails(emails: string[] = emailsInput) {
    if (!emails.length) {
      emailError = undefined
      return false
    }

    if (emails.length > maxItems) {
      emailError = `Max ${maxItems} users can be invited at once`
      return false
    }

    const invalidEmails = emails.filter(email => emailValidator(email) !== true)

    if (invalidEmails.length) {
      emailError =
        invalidEmails.length === 1
          ? `Invalid email address: ${invalidEmails[0]}`
          : `Invalid email addresses: ${invalidEmails.join(", ")}`
      return false
    }

    emailError = undefined
    return true
  }

  const handleEmailsChange = () => {
    validateWorkspaceEmails()
  }

  const searchExistingUsers = async (search: string) => {
    const nextSearchId = ++userSearchId
    const trimmedSearch = search.trim()
    if (!trimmedSearch) {
      suggestedUsers = []
      return
    }

    isSearchingUsers = true
    try {
      const response = await API.searchUsers({
        query: { fuzzy: { email: trimmedSearch } },
        limit: 8,
      })
      if (nextSearchId !== userSearchId) {
        return
      }
      suggestedUsers = (response.data || []).filter(
        (user): user is SuggestedUser => !!user.email
      )
      highlightedUserIndex = suggestedUsers.findIndex(
        user => !isSuggestedUserSelected(user)
      )
    } catch (error) {
      if (nextSearchId === userSearchId) {
        suggestedUsers = []
        highlightedUserIndex = -1
      }
    } finally {
      if (nextSearchId === userSearchId) {
        isSearchingUsers = false
      }
    }
  }

  const clearUserSearch = () => {
    clearTimeout(userSearchTimeout)
    userSearchId += 1
    suggestedUsers = []
    highlightedUserIndex = -1
    isSearchingUsers = false
  }

  const handlePendingEmailInput = () => {
    clearTimeout(userSearchTimeout)
    if (!useWorkspaceInviteModal || !pendingEmailInput.trim()) {
      clearUserSearch()
      return
    }
    userSearchTimeout = setTimeout(
      () => searchExistingUsers(pendingEmailInput),
      350
    )
  }

  const selectSuggestedUser = (user: SuggestedUser) => {
    if (!user?.email || isSuggestedUserSelected(user)) {
      return
    }
    const nextEmails = [...emailsInput, user.email]
    emailsInput = nextEmails
    pendingEmailInput = ""
    suggestedUsers = []
    highlightedUserIndex = -1
    validateWorkspaceEmails(nextEmails)
  }

  const updateHighlightedUser = (direction: 1 | -1) => {
    if (!suggestedUsers.length) {
      return
    }
    const startIndex = highlightedUserIndex === -1 ? 0 : highlightedUserIndex
    for (let offset = 1; offset <= suggestedUsers.length; offset++) {
      const nextIndex =
        (startIndex + direction * offset + suggestedUsers.length) %
        suggestedUsers.length
      if (!isSuggestedUserSelected(suggestedUsers[nextIndex])) {
        highlightedUserIndex = nextIndex
        return
      }
    }
    highlightedUserIndex = -1
  }

  const isSuggestedUserSelected = (user: SuggestedUser) => {
    const userEmail = user?.email?.trim().toLowerCase()
    return emailsInput.some(email => email.trim().toLowerCase() === userEmail)
  }

  const handleEmailPickerKeydown = (event: EmailPickerKeydownEvent) => {
    if (!suggestedUsers.length) {
      return
    }

    if (event.detail?.key === "ArrowDown") {
      event.detail.preventDefault()
      updateHighlightedUser(1)
    } else if (event.detail?.key === "ArrowUp") {
      event.detail.preventDefault()
      updateHighlightedUser(-1)
    } else if (
      ["Enter", "Tab"].includes(event.detail?.key) &&
      highlightedUserIndex >= 0
    ) {
      event.detail.preventDefault()
      selectSuggestedUser(suggestedUsers[highlightedUserIndex])
    }
  }

  onDestroy(() => {
    clearTimeout(userSearchTimeout)
  })

  function buildWorkspaceUsers(): UserInfo[] {
    return emailsInput.map(email => ({
      email,
      role: selectedRole,
      appRole:
        workspaceOnly && selectedRole === Constants.BudibaseRoles.AppUser
          ? endUserRole
          : undefined,
      password: generateTemporaryPassword({ policy: $admin.passwordPolicy }),
      forceResetPassword: true,
    }))
  }

  function buildUserInputs(): UserInfo[] {
    return userData.map(input => ({
      email: input.email || "",
      role: input.role || Constants.BudibaseRoles.AppUser,
      password: input.password,
      forceResetPassword: input.forceResetPassword,
    }))
  }

  const onConfirm = () => {
    if (useWorkspaceInviteModal) {
      const isValid = validateWorkspaceEmails()
      if (!isValid || exceeded || !onboardingType) {
        return keepOpen
      }

      return showOnboardingTypeModal(
        {
          users: buildWorkspaceUsers(),
          groups: userGroups,
          assignToWorkspace,
        },
        onboardingType
      )
    }

    let valid = true
    userData.forEach((input, index) => {
      valid = validateInput(input, index) && valid
    })
    if (!valid) {
      return keepOpen
    }
    showOnboardingTypeModal({
      users: buildUserInputs(),
      groups: userGroups,
      assignToWorkspace,
    })
  }
</script>

<ModalContent
  {onConfirm}
  size="M"
  title={useWorkspaceInviteModal ? undefined : "Add new users"}
  confirmText={useWorkspaceInviteModal ? "Invite users" : "Add users"}
  cancelText="Cancel"
  disableCancelOnConfirm={true}
  showCloseIcon={false}
  disabled={useWorkspaceInviteModal
    ? !parsedEmails.length || exceeded || !onboardingType || !!emailError
    : hasError || !userData.length || exceeded}
>
  <svelte:fragment slot="header">
    {#if useWorkspaceInviteModal}
      <span class="modal-title">
        {#if showInviteIcon}
          <Icon
            name="user-plus"
            size="XL"
            color="var(--spectrum-global-color-gray-600)"
          />
        {/if}
        <span>{inviteTitle}</span>
      </span>
    {/if}
  </svelte:fragment>
  {#if useWorkspaceInviteModal}
    <div class="workspace-invite-modal">
      <Layout noPadding gap="S">
        <div class="user-email-picker">
          <PillInput
            label="Type or paste emails below, separated by commas"
            bind:value={emailsInput}
            bind:inputValue={pendingEmailInput}
            error={emailError}
            splitOnSpace={true}
            maxItems={maxItems + 1}
            on:change={handleEmailsChange}
            on:input={handlePendingEmailInput}
            on:keydown={handleEmailPickerKeydown}
            on:blur={clearUserSearch}
          />

          {#if suggestedUsers.length}
            <div class="user-suggestions" role="listbox">
              {#each suggestedUsers as user, index (user._id || user.email)}
                {@const userSelected = isSuggestedUserSelected(user)}
                <button
                  class="user-suggestion"
                  class:is-highlighted={highlightedUserIndex === index}
                  class:is-selected={userSelected}
                  type="button"
                  role="option"
                  disabled={userSelected}
                  aria-disabled={userSelected}
                  aria-selected={highlightedUserIndex === index}
                  onmouseenter={() => (highlightedUserIndex = index)}
                  onmousedown={event => {
                    event.preventDefault()
                    selectSuggestedUser(user)
                  }}
                >
                  <Avatar
                    size="S"
                    initials={helpers.getUserInitials(user)}
                    color={helpers.getUserColor(user)}
                  />
                  <span class="user-suggestion-details">
                    <span class="user-suggestion-name">
                      {helpers.getUserLabel(user)}
                    </span>
                    <span class="user-suggestion-email">{user.email}</span>
                  </span>
                  {#if userSelected}
                    <span class="user-suggestion-check">
                      <Icon name="check" size="S" />
                    </span>
                  {/if}
                </button>
              {/each}
            </div>
          {:else if isSearchingUsers}
            <div class="user-suggestions loading">Searching...</div>
          {/if}
        </div>

        <GlobalRoleSelect
          bind:value={selectedRole}
          label={workspaceOnly ? "Workspace access" : "Organisation role"}
          options={workspaceOnly
            ? workspaceRoleOptions
            : Constants.BudibaseRoleOptions}
          size="L"
        />

        {#if workspaceOnly && selectedRole === Constants.BudibaseRoles.Creator}
          <Body size="S"
            >Creators can edit this workspace and create new workspaces.</Body
          >
        {/if}
        {#if workspaceOnly && selectedRole === Constants.BudibaseRoles.AppUser}
          <Select
            label="App role"
            size="L"
            bind:value={endUserRole}
            options={endUserRoleOptions}
            getOptionLabel={option => option.label}
            getOptionValue={option => option.value}
            getOptionColour={option => option.color}
            placeholder={false}
          />
          {#if endUserRole === Constants.Roles.BASIC && hasWorkspaceGroups}
            <Body size="S">
              Basic adds a direct role only if no group grants access to this
              workspace.
            </Body>
          {/if}
        {/if}

        {#if showGroupSelect && $licensing.groupsEnabled && internalGroups?.length}
          <Multiselect
            bind:value={userGroups}
            placeholder={defaultGroup
              ? "Default group for new users"
              : "No groups"}
            label="Add to groups (optional)"
            options={internalGroups}
            getOptionLabel={option => option.name}
            getOptionValue={option => option._id || ""}
          />
        {/if}

        {#if defaultGroup}
          <Body size="S">
            New users join <b>{defaultGroup.name}</b> by default.
            {#if defaultGroupRoleLabel}
              Its role in this workspace is <b>{defaultGroupRoleLabel}</b>.
            {/if}
            This group may grant access to other workspaces. Existing users keep
            their groups.
          </Body>
        {/if}
        <div class="onboarding">
          <Label size="L">Select onboarding</Label>
          <RadioGroup
            bind:value={onboardingType}
            options={onboardingOptions}
            getOptionLabel={option => option.label}
            getOptionValue={option => option.value}
            getOptionSubtitle={option => option.subtitle}
            getOptionDisabled={option => option.disabled}
          />
        </div>

        {#if reached}
          <div class="user-notification">
            <Icon name="info" />
            <span>
              {capitalise($licensing.license?.plan.type || "")} plan is limited to
              {$licensing.userLimit}
              users. Upgrade your plan to add more users</span
            >
          </div>
        {/if}
      </Layout>
    </div>
  {:else}
    <Layout noPadding gap="XS">
      <Label>Email address</Label>
      {#each userData as input, index}
        <div
          style="display: flex;
          align-items: center;
          flex-direction: row;"
        >
          <div style="flex: 1 1 auto;">
            <InputDropdown
              inputType="email"
              bind:inputValue={input.email}
              bind:dropdownValue={input.role}
              options={Constants.BudibaseRoleOptions}
              error={input.error}
              on:blur={() => validateInput(input, index)}
            />
          </div>
          <div class="icon">
            <Icon
              name="x"
              hoverable
              size="S"
              on:click={() => removeInput(index)}
            />
          </div>
        </div>
      {/each}

      {#if reached}
        <div class="user-notification">
          <Icon name="info" />
          <span>
            {capitalise($licensing.license?.plan.type || "")} plan is limited to
            {$licensing.userLimit}
            users. Upgrade your plan to add more users</span
          >
        </div>
      {:else}
        <div>
          <ActionButton on:click={addNewInput} icon="plus"
            >Add email</ActionButton
          >
        </div>
      {/if}
    </Layout>
  {/if}

  {#if !useWorkspaceInviteModal && showGroupSelect && $licensing.groupsEnabled && internalGroups?.length}
    <Multiselect
      bind:value={userGroups}
      placeholder={defaultGroup ? "Default group for new users" : "No groups"}
      label="Groups"
      options={internalGroups}
      getOptionLabel={option => option.name}
      getOptionValue={option => option._id || ""}
    />
  {/if}
  {#if !useWorkspaceInviteModal && defaultGroup}
    <Body size="S">New users join <b>{defaultGroup.name}</b> by default.</Body>
  {/if}
</ModalContent>

<style>
  .user-notification {
    display: flex;
    align-items: center;
    flex-direction: row;
    gap: var(--spacing-m);
  }
  .icon {
    width: 10%;
    align-self: flex-start;
    margin-top: 8px;
  }
  .onboarding {
    display: flex;
    flex-direction: column;
    gap: var(--spacing-s);
  }
  .onboarding :global(.spectrum-FieldGroup--vertical) {
    gap: 0;
  }
  .onboarding :global(.spectrum-Radio-label.radio-label) {
    display: inline-flex;
    align-items: center;
    gap: var(--spacing-s);
  }
  .onboarding :global(.radio-label-subtitle) {
    color: var(--spectrum-global-color-gray-600);
    font-size: 14px;
  }
  .onboarding :global(.spectrum-Radio-button:before) {
    background: var(--spectrum-global-color-black);
    border-color: var(--spectrum-global-color-gray-600);
  }
  .onboarding
    :global(.spectrum-Radio-input:checked + .spectrum-Radio-button:before) {
    border-color: var(--spectrum-global-color-blue-700);
    background:
      radial-gradient(
        circle,
        var(--spectrum-global-color-black) 0 3px,
        transparent 4px
      ),
      var(--spectrum-global-color-blue-700);
  }
  .modal-title {
    display: inline-flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--spacing-xs);
  }
  .workspace-invite-modal :global(.spectrum-Radio-label),
  .workspace-invite-modal :global(.spectrum-Textfield-input),
  .workspace-invite-modal :global(.spectrum-Tags-itemLabel),
  .workspace-invite-modal :global(.error),
  .workspace-invite-modal :global(.radio-label-subtitle) {
    font-size: 14px;
  }
  .workspace-invite-modal :global(.pill-input) {
    gap: 6px;
    padding: 8px;
  }
  .user-email-picker {
    position: relative;
  }
  .user-suggestions {
    position: absolute;
    z-index: 2;
    top: calc(100% + 4px);
    left: 0;
    right: 0;
    padding: 4px;
    border: 1px solid var(--spectrum-global-color-gray-200);
    border-radius: var(--spectrum-global-dimension-size-50);
    background: var(--spectrum-global-color-gray-50);
    box-shadow: 0 1px 4px var(--drop-shadow);
  }
  .user-suggestions.loading {
    color: var(--spectrum-global-color-gray-600);
    font-size: 14px;
    padding: 8px;
  }
  .user-suggestion {
    width: 100%;
    display: flex;
    align-items: center;
    gap: var(--spacing-s);
    padding: 6px 8px;
    border: 0;
    border-radius: var(--spectrum-global-dimension-size-50);
    background: transparent;
    color: var(--spectrum-global-color-gray-800);
    text-align: left;
    cursor: pointer;
  }
  .user-suggestion:hover,
  .user-suggestion.is-highlighted {
    background: var(--spectrum-global-color-gray-100);
  }
  .user-suggestion.is-selected {
    color: var(--spectrum-global-color-gray-600);
    cursor: default;
  }
  .user-suggestion.is-selected:hover,
  .user-suggestion.is-selected.is-highlighted {
    background: transparent;
  }
  .user-suggestion-details {
    min-width: 0;
    display: flex;
    flex-direction: column;
    flex: 1;
  }
  .user-suggestion-name,
  .user-suggestion-email {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .user-suggestion-name {
    font-size: 14px;
    font-weight: 600;
  }
  .user-suggestion-email {
    color: var(--spectrum-global-color-gray-600);
    font-size: 12px;
  }
  .user-suggestion-check {
    display: inline-flex;
    align-items: center;
    color: var(--spectrum-global-color-gray-600);
  }
</style>
