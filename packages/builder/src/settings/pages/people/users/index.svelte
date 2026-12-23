<script lang="ts">
  import {
    Button,
    Table,
    Modal,
    Search,
    notifications,
    Pagination,
    InlineAlert,
    ActionButton,
    Icon,
  } from "@budibase/bbui"
  import AddUserModal from "./_components/AddUserModal.svelte"
  import { users } from "@/stores/portal/users"
  import { groups } from "@/stores/portal/groups"
  import { auth } from "@/stores/portal/auth"
  import { licensing } from "@/stores/portal/licensing"
  import { organisation } from "@/stores/portal/organisation"
  import { admin } from "@/stores/portal/admin"
  import { workspaceStore } from "@/stores/builder/workspace"
  import { onMount } from "svelte"
  import DeleteRowsButton from "@/components/backend/DataTable/buttons/DeleteRowsButton.svelte"
  import UpgradeModal from "@/components/common/users/UpgradeModal.svelte"
  import { roles } from "@/stores/builder"
  import GroupsTableRenderer from "./_components/GroupsTableRenderer.svelte"
  import WorkspacesTableRenderer from "./_components/WorkspacesTableRenderer.svelte"
  import RoleTableRenderer from "./_components/RoleTableRenderer.svelte"
  import EmailTableRenderer from "./_components/EmailTableRenderer.svelte"
  import DateAddedRenderer from "./_components/DateAddedRenderer.svelte"
  import PasswordModal from "./_components/PasswordModal.svelte"
  import InvitedModal from "./_components/InvitedModal.svelte"
  import ImportUsersModal from "./_components/ImportUsersModal.svelte"
  import EditWorkspaceUserModal from "./_components/EditWorkspaceUserModal.svelte"
  import { get } from "svelte/store"
  import { Constants, Utils, fetchData } from "@budibase/frontend-core"
  import { API } from "@/api"
  import { OnboardingType } from "@/constants"
  import { sdk } from "@budibase/shared-core"
  import { bb } from "@/stores/bb"
  import type {
    AccountMetadata,
    BulkUserCreated,
    InviteUsersResponse,
    User as UserDoc,
    UserGroup,
  } from "@budibase/types"
  import type { UserInfo } from "@/types"
  import RouteActions from "@/settings/components/RouteActions.svelte"
  import { generateTemporaryPassword } from "@/helpers/password"
  import {
    assignCreatedUsersToWorkspace,
    assignExistingUsersToWorkspace,
    assignExistingUsersToGroups,
    buildWorkspaceInvitePayload,
    dedupeUsersByEmail,
    getEffectiveGroupIds,
    type UserData,
  } from "./workspaceInviteUtils"
  import {
    getWorkspaceAssignments,
    type WorkspaceAccess,
  } from "./workspaceAccess"

  interface User extends UserDoc {
    tenantOwnerEmail?: string
  }

  interface EnrichedUser extends Omit<User, "userGroups"> {
    name: string
    userGroups: UserGroup[]
    apps: string[]
    access: number
    workspaceAccess?: WorkspaceAccess
  }

  export interface Props {
    workspaceOnly: boolean
  }

  let { workspaceOnly }: Props = $props()

  const isWorkspaceOnly = workspaceOnly === true

  const PAGE_SIZE = 8
  const TABLE_MIN_HEIGHT = 36 + 55 * PAGE_SIZE
  const initialWorkspaceId = (() => {
    const id = get(workspaceStore).appId
    return id ? sdk.workspaces.getProdWorkspaceID(id) : ""
  })()

  const fetch = fetchData({
    API,
    datasource: {
      type: "user",
      workspaceId: isWorkspaceOnly ? initialWorkspaceId : undefined,
    },
    options: {
      paginate: true,
      limit: PAGE_SIZE,
      query: {},
    },
  })

  let groupsLoaded = $state(
    !isWorkspaceOnly && (!$licensing.groupsEnabled || !!$groups?.length)
  )
  let accessLoadFailed = $state(false)
  let tenantOwner = $state<AccountMetadata | null>(null)
  let createUserModal = $state<Modal>()
  let inviteConfirmationModal = $state<Modal>()
  let passwordModal = $state<Modal>()
  let importUsersModal = $state<Modal>()
  let userLimitReachedModal = $state<Modal>()
  let editWorkspaceUserModal = $state<Modal>()
  let searchEmail = $state<string | undefined>()
  let selectedRows = $state<User[]>([])
  let selectedWorkspaceUser = $state<EnrichedUser | null>(null)
  let bulkSaveResponse = $state<BulkUserCreated>()
  let addedToWorkspaceEmails = $state<string[]>([])
  let userData = $state<UserData>({ users: [], groups: [] })
  let inviteUsersResponse = $state<InviteUsersResponse>({
    successful: [],
    unsuccessful: [],
  })

  const buildEnrichedUsers = (
    rows: User[],
    owner: AccountMetadata | null,
    allGroups: UserGroup[]
  ): EnrichedUser[] => {
    return (
      rows?.map<EnrichedUser>(user => {
        const { assignments, memberGroups, groupsMissing } =
          getWorkspaceAssignments({
            user,
            groups: allGroups,
          })
        const tenantOwnerEmail = owner?.email
        const role = Constants.ExtendedBudibaseRoleOptions.find(
          x => x.value === users.getUserRole({ ...user, tenantOwnerEmail })
        )!
        const workspaceAccess: WorkspaceAccess | undefined = isWorkspaceOnly
          ? {
              groups: [],
              ...assignments.get(currentWorkspaceId),
              groupsMissing,
            }
          : undefined
        return {
          ...user,
          name: user.firstName ? user.firstName + " " + user.lastName : "",
          tenantOwnerEmail,
          userGroups: memberGroups,
          workspaceAccess,
          __selectable:
            role.value !== Constants.BudibaseRoles.Owner &&
            $auth.user?.email !== user.email &&
            (!isWorkspaceOnly ||
              (!!workspaceAccess?.direct &&
                !sdk.users.isAdminOrGlobalBuilder(user))),
          apps: [...assignments.keys()],
          access: role.sortOrder,
        }
      }) || []
    )
  }

  const refreshUserList = async () => {
    await fetch.refresh()
  }

  const updateFetch = (email: string | undefined, workspaceId: string) => {
    if (isWorkspaceOnly && !workspaceId) {
      return
    }
    const datasource = {
      type: "user" as const,
      workspaceId: isWorkspaceOnly ? workspaceId : undefined,
    }
    const query: Record<string, any> = {}
    if (email) {
      query.fuzzy = { email }
    }
    const fetchOptions = { datasource, query }
    fetch.update(fetchOptions)
  }
  const debouncedUpdateFetch = Utils.debounce(updateFetch, 250)

  const showOnboardingTypeModal = async (
    addUsersData: UserData,
    onboardingType?: string
  ) => {
    userData = isWorkspaceOnly
      ? await removingDuplicities(addUsersData)
      : dedupeUsersByEmail(addUsersData)
    if (!userData?.users?.length) {
      return
    }

    if ($organisation.isSSOEnforced) {
      // bypass the onboarding type selection if sso is enforced
      await chooseCreationType(OnboardingType.EMAIL)
    } else if (onboardingType) {
      await chooseCreationType(onboardingType)
    }
  }

  async function createUserFlow() {
    const workspaceId = currentWorkspaceId
    const availableGroups = $groups
    const invitation = userData
    let usersForInvite = invitation?.users ?? []
    let assignedExistingUsers = false
    if (isWorkspaceOnly) {
      const result = await assignExistingUsersToWorkspace(
        invitation,
        workspaceId,
        availableGroups
      )
      usersForInvite = result.usersToInvite
      const shouldShowInviteModal = usersForInvite.length > 0
      assignedExistingUsers = result.assignedCount > 0

      if (result.assignedCount && !shouldShowInviteModal) {
        notifications.success("Users added to workspace")
      }
      if (result.failedCount) {
        notifications.error("Error adding some users to workspace")
      }
      if (!usersForInvite.length) {
        await refreshUserList()
        return
      }
    } else {
      const result = await assignExistingUsersToGroups(invitation)
      usersForInvite = result.newUsers
      if (result.assignedCount && !usersForInvite.length) {
        notifications.success("Users added to groups")
      }
      if (result.failedCount) {
        notifications.error("Error adding some users to groups")
      }
      if (!usersForInvite.length) {
        await groups.init()
        await refreshUserList()
        return
      }
    }

    const assignToWorkspace = invitation.assignToWorkspace ?? isWorkspaceOnly
    const effectiveGroupIds = getEffectiveGroupIds(
      invitation.groups,
      availableGroups
    )
    const payload = buildWorkspaceInvitePayload(
      usersForInvite,
      effectiveGroupIds,
      workspaceId,
      assignToWorkspace,
      availableGroups
    )
    try {
      inviteUsersResponse = await users.invite(payload)
      await refreshUserList()
      inviteConfirmationModal?.show()
    } catch (error) {
      if (assignedExistingUsers) {
        await refreshUserList()
      }
      notifications.error("Error inviting user")
    }
  }

  const removingDuplicities = async (userData: UserData): Promise<UserData> => {
    const dedupedUserData = dedupeUsersByEmail(userData)
    const currentUserEmails = isWorkspaceOnly
      ? []
      : (await users.fetch())?.map(x => x.email.toLowerCase()) || []
    const newUsers: UserInfo[] = dedupedUserData.users.filter(
      user => !currentUserEmails.includes(user.email.toLowerCase())
    )

    if (!newUsers.length && !isWorkspaceOnly) {
      notifications.info("Duplicated! There is no new users to add.")
    }
    return { ...userData, users: newUsers }
  }

  const createUsersFromCsv = async (userCsvData: any) => {
    const {
      userEmails,
      usersRole,
      usersAppRole,
      userGroups: groups,
    } = userCsvData

    const users: UserInfo[] = []
    for (const email of userEmails) {
      // Skip empty or whitespace-only emails
      if (!email || !email.trim()) {
        continue
      }

      const newUser = {
        email: email.trim(),
        role: usersRole,
        appRole:
          usersRole === Constants.BudibaseRoles.AppUser
            ? usersAppRole || Constants.Roles.BASIC
            : undefined,
        password: generateTemporaryPassword({ policy: $admin.passwordPolicy }),
        forceResetPassword: true,
      }

      users.push(newUser)
    }

    userData = isWorkspaceOnly
      ? await removingDuplicities({
          groups,
          users,
          assignToWorkspace: isWorkspaceOnly,
        })
      : dedupeUsersByEmail({
          groups,
          users,
          assignToWorkspace: isWorkspaceOnly,
        })
    if (!userData.users.length) return

    return createUsers()
  }

  async function createUsers() {
    const workspaceId = currentWorkspaceId
    const availableGroups = $groups
    const invitation = userData
    try {
      addedToWorkspaceEmails = []
      let usersForCreation = isWorkspaceOnly
        ? await removingDuplicities(invitation)
        : dedupeUsersByEmail(invitation)

      if (isWorkspaceOnly) {
        const result = await assignExistingUsersToWorkspace(
          usersForCreation,
          workspaceId,
          availableGroups
        )
        usersForCreation = { ...usersForCreation, users: result.usersToInvite }
        addedToWorkspaceEmails = result.addedToWorkspaceEmails

        if (result.assignedCount && !usersForCreation.users.length) {
          notifications.success("Users added to workspace")
        }
        if (result.failedCount) {
          notifications.error("Error adding some users to workspace")
        }
        if (!usersForCreation.users.length) {
          await refreshUserList()
          return
        }
      } else {
        const result = await assignExistingUsersToGroups(usersForCreation)
        usersForCreation = { ...usersForCreation, users: result.newUsers }

        if (result.assignedCount && !usersForCreation.users.length) {
          notifications.success("Users added to groups")
        }
        if (result.failedCount) {
          notifications.error("Error adding some users to groups")
        }
        if (!usersForCreation.users.length) {
          await groups.init()
          await refreshUserList()
          return
        }
      }

      const effectiveGroupIds = getEffectiveGroupIds(
        usersForCreation.groups,
        availableGroups
      )
      bulkSaveResponse = (await users.create({
        ...usersForCreation,
        groups: effectiveGroupIds,
      })) || {
        successful: [],
        unsuccessful: [],
      }
      const assignToWorkspace = invitation.assignToWorkspace ?? isWorkspaceOnly
      if (
        assignToWorkspace &&
        workspaceId &&
        bulkSaveResponse.successful?.length
      ) {
        const assignmentResult = await assignCreatedUsersToWorkspace(
          bulkSaveResponse.successful,
          usersForCreation.users,
          workspaceId,
          effectiveGroupIds,
          availableGroups
        )
        if (assignmentResult.failedCount) {
          notifications.error("Error adding some users to workspace")
        }
      }
      notifications.success("Successfully created user")
      await groups.init()
      passwordModal?.show()
      await refreshUserList()
    } catch (error) {
      if (addedToWorkspaceEmails.length > 0) {
        await refreshUserList()
      }
      console.error(error)
      notifications.error("Error creating user")
    }
  }

  async function chooseCreationType(onboardingType: string) {
    if (onboardingType === OnboardingType.EMAIL) {
      await createUserFlow()
    } else {
      await createUsers()
    }
  }

  const deleteUsers = async () => {
    try {
      let ids = selectedRows.map(user => user._id)

      if (selectedRows.some(u => u.scimInfo?.isSync)) {
        notifications.error("You cannot remove users created via your AD")
        return
      }

      if (isWorkspaceOnly) {
        const workspaceId = currentWorkspaceId
        if (!workspaceId || !isWorkspaceQueryReady) {
          notifications.error("Workspace not found")
          return
        }

        const settled = await Promise.allSettled(
          selectedRows.map(async user => {
            if (!user._id) {
              throw new Error("User ID missing")
            }

            let rev = user._rev
            if (!rev) {
              const fullUser = await users.get(user._id)
              rev = fullUser?._rev
            }
            if (!rev) {
              throw new Error("User revision missing")
            }

            await users.removeUserFromWorkspace(user._id, rev, workspaceId)
          })
        )
        const failed = settled.filter(result => result.status === "rejected")
        const removed = settled.length - failed.length

        if (removed > 0) {
          notifications.success(
            `Removed direct access for ${removed} ${removed === 1 ? "user" : "users"}`
          )
        }
        if (failed.length > 0) {
          notifications.error("Error removing some users from workspace")
        }
      } else {
        if (ids.includes(get(auth).user?._id)) {
          notifications.error("You cannot delete yourself")
          return
        }

        if (ids.length > 0) {
          await users.bulkDelete(
            selectedRows.map(user => ({
              userId: user._id!,
              email: user.email,
            }))
          )
        }

        notifications.success(
          `Successfully deleted ${selectedRows.length} users`
        )
      }

      selectedRows = []
      await refreshUserList()
    } catch (error) {
      notifications.error(
        isWorkspaceOnly
          ? "Error removing users from workspace"
          : "Error deleting users"
      )
    }
  }

  const onRowClick = ({ detail }: { detail: EnrichedUser }) => {
    if (isWorkspaceOnly) {
      selectedWorkspaceUser = { ...detail }
      editWorkspaceUserModal?.show()
      return
    }
    bb.settings(`/people/users/${detail._id}`)
  }

  const onWorkspaceUserSaved = async () => {
    await refreshUserList()
  }

  const currentWorkspaceId = $derived(
    $workspaceStore.appId
      ? sdk.workspaces.getProdWorkspaceID($workspaceStore.appId)
      : ""
  )
  const workspaceReady = $derived(!isWorkspaceOnly || !!currentWorkspaceId)
  const isWorkspaceQueryReady = $derived(
    !isWorkspaceOnly ||
      fetch.options.datasource.workspaceId === currentWorkspaceId
  )
  const tableLoading = $derived(
    !workspaceReady || !isWorkspaceQueryReady || !$fetch.loaded || !groupsLoaded
  )
  const customRenderers = $derived(
    [
      { column: "email", component: EmailTableRenderer },
      { column: "role", component: RoleTableRenderer },
      !isWorkspaceOnly &&
        $licensing.groupsEnabled && {
          column: "userGroups",
          component: GroupsTableRenderer,
        },
      !isWorkspaceOnly && {
        column: "workspaces",
        component: WorkspacesTableRenderer,
      },
      isWorkspaceOnly && { column: "createdAt", component: DateAddedRenderer },
    ].filter(Boolean)
  )
  const isOwner = $derived($auth.accountPortalAccess && $admin.cloud)
  const readonly = $derived(
    !sdk.users.isAdmin($auth.user) ||
      (isWorkspaceOnly && (!groupsLoaded || accessLoadFailed))
  )
  const schema = $derived({
    email: {
      displayName: "Email",
      sortable: false,
      width: "minmax(200px, max-content)",
      minWidth: "200px",
    },
    role: {
      displayName: isWorkspaceOnly ? "Workspace access" : "Organisation role",
      sortable: false,
      width: "1fr",
    },
    ...(!isWorkspaceOnly &&
      $licensing.groupsEnabled && {
        userGroups: { sortable: false, displayName: "Groups", width: "1fr" },
      }),
    ...(isWorkspaceOnly
      ? {
          createdAt: {
            displayName: "Date added",
            sortable: false,
            width: "1fr",
            minWidth: "160px",
          },
        }
      : {
          workspaces: {
            sortable: false,
            width: "1fr",
            preventSelectRow: false,
          },
        }),
  })
  const enrichedUsers = $derived(
    buildEnrichedUsers($fetch.rows as User[], tenantOwner, $groups)
  )
  const shouldOpenWorkspaceInviteModal = $derived(
    isWorkspaceOnly &&
      $bb.settings.route?.entry?.path === "/people/workspace" &&
      $bb.settings.route?.hash === "#invite"
  )

  let previousWorkspaceId = initialWorkspaceId
  $effect(() => {
    if (isWorkspaceOnly && previousWorkspaceId !== currentWorkspaceId) {
      previousWorkspaceId = currentWorkspaceId
      selectedRows = []
      selectedWorkspaceUser = null
    }
    debouncedUpdateFetch(searchEmail, currentWorkspaceId)
  })

  $effect(() => {
    if (shouldOpenWorkspaceInviteModal && createUserModal && !readonly) {
      createUserModal.show()
      bb.settings("/people/workspace")
    }
  })

  onMount(async () => {
    try {
      if (isWorkspaceOnly) {
        await Promise.all([roles.fetch(), groups.init({ throwOnError: true })])
      } else {
        roles
          .fetch()
          .catch(() => notifications.error("Error fetching role data"))
        await groups.init()
      }
    } catch {
      accessLoadFailed = true
    } finally {
      groupsLoaded = true
    }
    try {
      tenantOwner = await users.getAccountHolder()
    } catch (err: any) {
      if (err.status !== 404) {
        notifications.error("Error fetching account holder")
      }
    }
  })
</script>

<div class="people-page">
  {#if accessLoadFailed}
    <InlineAlert
      type="error"
      header="Workspace access is read-only"
      message="Roles or groups could not be loaded. Refresh before changing access."
    />
  {/if}
  {#if $licensing.errUserLimit}
    <InlineAlert
      type="error"
      onConfirm={() => {
        if (isOwner) {
          licensing.goToUpgradePage()
        } else {
          window.open("https://budibase.com/pricing/", "_blank")
        }
      }}
      buttonText={isOwner ? "Upgrade" : "View plans"}
      cta
      header="Account de-activated"
      message="Due to the free plan user limit being exceeded, your account has been de-activated.
      Upgrade your plan to re-activate your account."
    />
  {/if}
  <RouteActions>
    <div class="controls">
      {#if !readonly}
        <div class="buttons">
          {#if selectedRows.length > 0}
            <DeleteRowsButton
              item="user"
              action={isWorkspaceOnly ? "Remove direct access for" : "Delete"}
              confirmationTitle={isWorkspaceOnly
                ? "Remove direct workspace access?"
                : "Confirm user deletion"}
              confirmationButtonText={isWorkspaceOnly
                ? "Remove direct access"
                : "Delete users"}
              confirmationNote={isWorkspaceOnly && $licensing.groupsEnabled
                ? "Group access remains. Removing a direct app role can give someone more access through a group."
                : undefined}
              on:updaterows
              selectedRows={[...selectedRows]}
              deleteRows={deleteUsers}
            />
          {:else}
            <Search bind:value={searchEmail} placeholder="Search" />
            {#if !isWorkspaceOnly}
              <ActionButton
                size="M"
                quiet
                on:click={() =>
                  $licensing.userLimitReached
                    ? userLimitReachedModal?.show()
                    : importUsersModal?.show()}
                disabled={readonly}
              >
                <Icon name={"upload-simple"} size="M" />
              </ActionButton>
              <Button
                size="M"
                disabled={readonly}
                on:click={() =>
                  $licensing.userLimitReached
                    ? userLimitReachedModal?.show()
                    : createUserModal?.show()}
                cta
              >
                Invite users
              </Button>
            {/if}
            {#if isWorkspaceOnly}
              <Button
                size="M"
                disabled={readonly}
                on:click={() =>
                  $licensing.userLimitReached
                    ? userLimitReachedModal?.show()
                    : createUserModal?.show()}
                cta
              >
                Invite to workspace
              </Button>
            {/if}
          {/if}
        </div>
      {/if}
    </div>
  </RouteActions>
  <div class="table-wrap" style={`min-height: ${TABLE_MIN_HEIGHT}px;`}>
    <Table
      on:click={onRowClick}
      {schema}
      bind:selectedRows
      data={tableLoading ? [] : enrichedUsers}
      allowEditColumns={false}
      allowEditRows={false}
      allowSelectRows={!readonly}
      selectOnRowClick={!isWorkspaceOnly}
      {customRenderers}
      loading={false}
      customPlaceholder={tableLoading}
      defaultSortColumn={"access"}
      stickyHeader={false}
    >
      <div slot="placeholder"></div>
    </Table>
  </div>

  <div class="pagination">
    <Pagination
      page={$fetch.pageNumber + 1}
      hasPrevPage={tableLoading ? false : $fetch.hasPrevPage}
      hasNextPage={tableLoading ? false : $fetch.hasNextPage}
      goToPrevPage={fetch.prevPage}
      goToNextPage={fetch.nextPage}
    />
  </div>
</div>

{#key currentWorkspaceId}
  <Modal bind:this={createUserModal} closeOnOutsideClick={false}>
    <AddUserModal
      {showOnboardingTypeModal}
      workspaceId={currentWorkspaceId}
      workspaceOnly={isWorkspaceOnly}
      useWorkspaceInviteModal={true}
      assignToWorkspace={isWorkspaceOnly}
      inviteTitle={isWorkspaceOnly
        ? "Invite users to workspace"
        : "Invite user to organisation"}
      showGroupSelect={!isWorkspaceOnly}
      showInviteIcon={isWorkspaceOnly}
    />
  </Modal>
{/key}

<Modal bind:this={inviteConfirmationModal}>
  <InvitedModal {inviteUsersResponse} />
</Modal>

<Modal bind:this={passwordModal} disableCancel={true}>
  {#if bulkSaveResponse}
    <PasswordModal
      createUsersResponse={bulkSaveResponse}
      userData={userData.users}
      {addedToWorkspaceEmails}
    />
  {/if}
</Modal>

{#if !isWorkspaceOnly}
  <Modal bind:this={importUsersModal}>
    <ImportUsersModal {createUsersFromCsv} />
  </Modal>
{/if}

<Modal bind:this={userLimitReachedModal}>
  <UpgradeModal {isOwner} />
</Modal>

{#if isWorkspaceOnly}
  <Modal bind:this={editWorkspaceUserModal} closeOnOutsideClick={false}>
    {#key selectedWorkspaceUser}
      <EditWorkspaceUserModal
        user={selectedWorkspaceUser}
        workspaceId={currentWorkspaceId}
        {readonly}
        isTenantOwner={selectedWorkspaceUser?.email === tenantOwner?.email}
        onsaved={onWorkspaceUserSaved}
      />
    {/key}
  </Modal>
{/if}

<style>
  .buttons {
    display: flex;
    gap: var(--spacing-s);
    align-items: center;
  }
  .pagination {
    display: flex;
    flex-direction: row;
    justify-content: flex-end;
    margin-left: auto;
  }
  .people-page {
    display: flex;
    flex-direction: column;
    gap: var(--spacing-l);
    min-height: calc(100% - (var(--spacing-l) * 2) - 36px);
  }
  .table-wrap {
    display: flex;
    flex-direction: column;
  }
  .controls {
    display: flex;
    flex-direction: row;
    justify-content: space-between;
    align-items: center;
    gap: var(--spacing-xl);
  }
  .controls :global(.spectrum-Search) {
    width: 200px;
  }
</style>
