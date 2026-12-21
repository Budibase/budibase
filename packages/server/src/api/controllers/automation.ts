import {
  cache,
  context,
  db as dbCore,
  events,
  HTTPError,
  roles,
  users,
} from "@budibase/backend-core"
import { automations, features } from "@budibase/pro"
import { sdk as coreSdk } from "@budibase/shared-core"
import { BuilderSocketEvent } from "@budibase/shared-core"
import {
  Automation,
  AutomationActionStepId,
  AutomationStatus,
  type AutomationStep,
  type AutomationTrigger,
  ClearAutomationLogRequest,
  ClearAutomationLogResponse,
  CreateAutomationRequest,
  CreateAutomationResponse,
  DeleteAutomationResponse,
  EmailTriggerAuthType,
  EmailTriggerInputs,
  FetchAutomationResponse,
  FindAutomationResponse,
  GetAutomationActionDefinitionsResponse,
  GetAutomationStepDefinitionsResponse,
  GetAutomationTriggerDefinitionsResponse,
  PermissionLevel,
  PermissionType,
  SearchAutomationLogsRequest,
  SearchAutomationLogsResponse,
  Table,
  TestAutomationRequest,
  TestAutomationResponse,
  TestEmailConnectionRequest,
  TestEmailConnectionResponse,
  TriggerAutomationRequest,
  TriggerAutomationResponse,
  UpdateAutomationRequest,
  UpdateAutomationResponse,
  UserCtx,
  Workspace,
  isEmailTrigger,
} from "@budibase/types"
import { testConnection } from "../../automations/email"
import { getActionDefinitions as actionDefs } from "../../automations/actions"
import { sanitizeAutomationTestResult } from "../../automations/sanitizeTestResult"
import * as triggers from "../../automations/triggers"
import {
  AutomationTestProgressEvent,
  clearTestProgress,
  recordTestProgress,
  getTestProgress,
} from "../../automations/testProgress"
import { updateTestHistory } from "../../automations/utils"
import { DocumentType } from "../../db/utils"
import env from "../../environment"
import sdk from "../../sdk"
import { isMaskedPassword } from "../../sdk/workspace/automations/utils"
import { getValidProjectIdsForDuplication } from "../../sdk/workspace/projects/utils"
import { isQsTrue } from "../../utilities"
import { projectAssignmentResult } from "../../utilities/projects"
import { withTestFlag } from "../../utilities/redis"
import { assertDocumentIdType } from "../../utilities/documentId"
import { builderSocket } from "../../websockets"

/*************************
 *                       *
 *   BUILDER FUNCTIONS   *
 *                       *
 *************************/

const getBashStepIds = ({ definition }: Automation) => {
  const collect = (step: AutomationStep | AutomationTrigger): string[] => {
    switch (step?.stepId) {
      case AutomationActionStepId.EXECUTE_BASH:
        return [step.id]
      case AutomationActionStepId.BRANCH:
        return Object.values(step.inputs?.children ?? {}).flatMap(children =>
          children.flatMap(collect)
        )
      case AutomationActionStepId.LOOP_V2:
        return step.inputs?.children?.flatMap(collect) ?? []
      default:
        return []
    }
  }
  return [definition.trigger, ...definition.steps].flatMap(collect)
}

const validateBashSteps = ({
  automation,
  existingAutomation,
}: {
  automation: Automation
  existingAutomation?: Automation
}) => {
  if (env.isBashAutomationEnabled()) {
    return
  }

  const savedIds = new Set(
    existingAutomation && getBashStepIds(existingAutomation)
  )
  for (const id of getBashStepIds(automation)) {
    // Consume each saved ID once so copying a step cannot add another one.
    if (!savedIds.delete(id)) {
      throw new HTTPError(
        "Invalid body - Bash automation steps are disabled",
        400
      )
    }
  }
}

async function createUnlocked(
  ctx: UserCtx<CreateAutomationRequest, CreateAutomationResponse>
) {
  const { sourceAutomationId, ...automation } = ctx.request.body

  // call through to update if already exists
  if (automation._id && automation._rev) {
    await updateUnlocked(ctx)
    return
  }

  const restoringDeletedAutomation = ctx.method === "PUT" && !!automation._id
  if (!restoringDeletedAutomation) {
    validateBashSteps({ automation })
  }
  const sourceAutomation =
    sourceAutomationId && !restoringDeletedAutomation
      ? await sdk.automations.get(sourceAutomationId)
      : undefined
  automation.projectIds = sourceAutomation
    ? await getValidProjectIdsForDuplication(sourceAutomation.projectIds)
    : await sdk.projects.resolveProjectIds(automation.projectIds)
  automation.appId = ctx.appId

  let createdAutomation: Automation

  if (coreSdk.automations.isRowAction(automation)) {
    const rowAction = await sdk.rowActions.create(
      automation.definition.trigger.inputs.tableId,
      {
        name: ctx.request.body.name,
      }
    )
    automation.definition.trigger.inputs.rowActionId = rowAction.id

    createdAutomation = await sdk.automations.get(rowAction.automationId)
    createdAutomation = await sdk.automations.create({
      ...automation,
      _id: createdAutomation._id,
      _rev: createdAutomation._rev,
      createdAt: createdAutomation.createdAt,
    })
  } else {
    createdAutomation = await sdk.automations.create(automation)
  }

  let projectAssignment
  // A history restore replays the saved snapshot, including its exclusions.
  if (!restoringDeletedAutomation) {
    projectAssignment = await projectAssignmentResult(
      sdk.projects.propagateProjectDependencyChanges({
        rootResourceId: createdAutomation._id!,
        currentProjectIds: createdAutomation.projectIds,
        previousProjectIds: sourceAutomation?.projectIds,
        previousResource: sourceAutomation,
        savedResource: createdAutomation,
      })
    )
  }

  ctx.body = {
    message: "Automation created successfully",
    automation: createdAutomation,
    projectAssignment,
  }
  builderSocket?.emitAutomationUpdate(ctx, createdAutomation)
}

async function updateUnlocked(
  ctx: UserCtx<UpdateAutomationRequest, UpdateAutomationResponse>
) {
  const { sourceAutomationId: _sourceAutomationId, ...automation } =
    ctx.request.body
  automation.appId = ctx.appId

  // Call through to create if it doesn't exist
  if (!automation._id || !automation._rev) {
    await createUnlocked(ctx)
    return
  }

  const existingAutomation = await sdk.automations.get(automation._id)
  validateBashSteps({ automation, existingAutomation })
  automation.projectIds = await sdk.projects.resolveUpdatedProjectIds({
    projectIds: automation.projectIds,
    currentProjectIds: existingAutomation.projectIds,
  })

  const updatedAutomation = await sdk.automations.update(automation)
  const projectAssignment = await projectAssignmentResult(
    sdk.projects.propagateProjectDependencyChanges({
      rootResourceId: updatedAutomation._id!,
      currentProjectIds: updatedAutomation.projectIds,
      previousProjectIds: existingAutomation.projectIds,
      previousResource: existingAutomation,
      savedResource: updatedAutomation,
    })
  )

  ctx.body = {
    message: `Automation ${automation._id} updated successfully.`,
    automation: updatedAutomation,
    projectAssignment,
  }
  builderSocket?.emitAutomationUpdate(ctx, updatedAutomation)
}

export async function create(
  ctx: UserCtx<CreateAutomationRequest, CreateAutomationResponse>
) {
  await sdk.projects.doWithProjectAssignmentsLockIfEnabled(() =>
    createUnlocked(ctx)
  )
}

export async function update(
  ctx: UserCtx<UpdateAutomationRequest, UpdateAutomationResponse>
) {
  await sdk.projects.doWithProjectAssignmentsLockIfEnabled(() =>
    updateUnlocked(ctx)
  )
}

export async function fetch(ctx: UserCtx<void, FetchAutomationResponse>) {
  const automations = await sdk.automations.fetch()
  ctx.body = { automations }
}

export async function find(ctx: UserCtx<void, FindAutomationResponse>) {
  ctx.body = await sdk.automations.get(ctx.params.id)
}

export async function destroy(ctx: UserCtx<void, DeleteAutomationResponse>) {
  const automationId = ctx.params.id
  assertDocumentIdType(automationId, DocumentType.AUTOMATION)

  const automation = await sdk.automations.get(ctx.params.id)
  if (coreSdk.automations.isRowAction(automation)) {
    ctx.throw(422, "Row actions automations cannot be deleted")
  }

  ctx.body = await sdk.automations.remove(automationId, ctx.params.rev)
  builderSocket?.emitAutomationDeletion(ctx, automationId)
}

export async function logSearch(
  ctx: UserCtx<SearchAutomationLogsRequest, SearchAutomationLogsResponse>
) {
  const prodWorkspaceId = dbCore.getProdWorkspaceID(ctx.appId)
  ctx.body = await context.doInWorkspaceContext(prodWorkspaceId, async () => {
    return await automations.logs.logSearch(ctx.request.body)
  })
}

export async function clearLogError(
  ctx: UserCtx<ClearAutomationLogRequest, ClearAutomationLogResponse>
) {
  const { automationId, appId } = ctx.request.body
  await context.doInWorkspaceContext(appId, async () => {
    const db = context.getProdWorkspaceDB()
    const metadata = await db.get<Workspace>(DocumentType.WORKSPACE_METADATA)
    if (!automationId) {
      delete metadata.automationErrors
      delete metadata.automationStops
    } else if (
      metadata.automationErrors &&
      metadata.automationErrors[automationId]
    ) {
      delete metadata.automationErrors[automationId]
    }
    if (
      automationId &&
      metadata.automationStops &&
      metadata.automationStops[automationId]
    ) {
      delete metadata.automationStops[automationId]
    }
    await db.put(metadata)
    await cache.workspace.invalidateWorkspaceMetadata(metadata.appId, metadata)
    ctx.body = { message: `Error logs cleared.` }
  })
}

export async function getActionList(
  ctx: UserCtx<void, GetAutomationActionDefinitionsResponse>
) {
  ctx.body = await actionDefs()
}

export async function getTriggerList(
  ctx: UserCtx<void, GetAutomationTriggerDefinitionsResponse>
) {
  ctx.body = triggers.TRIGGER_DEFINITIONS
}

export async function getDefinitionList(
  ctx: UserCtx<void, GetAutomationStepDefinitionsResponse>
) {
  ctx.body = {
    trigger: triggers.TRIGGER_DEFINITIONS,
    action: await actionDefs(),
  }
}

async function hydrateEmailConnectionPassword(
  inputs: TestEmailConnectionRequest
): Promise<EmailTriggerInputs> {
  const { automationId, ...emailInputs } = inputs
  if (emailInputs.authType === EmailTriggerAuthType.OAUTH2) {
    delete emailInputs.password
    return emailInputs
  }

  if (!isMaskedPassword(emailInputs.password)) {
    return emailInputs
  }

  if (!automationId) {
    throw new HTTPError(
      "Automation ID is required to test a saved password",
      400
    )
  }

  const automation = await context
    .getWorkspaceDB()
    .tryGet<Automation>(automationId)
  if (!automation) {
    throw new HTTPError("Automation not found", 404)
  }

  const trigger = automation.definition.trigger
  if (!trigger) {
    throw new HTTPError("No trigger found for automation", 400)
  }
  if (!isEmailTrigger(trigger)) {
    throw new HTTPError("Automation trigger is not an email trigger", 400)
  }
  if (!trigger.inputs.password) {
    throw new HTTPError("IMAP password is required", 400)
  }

  const stored = trigger.inputs
  const connectionMatches =
    emailInputs.host === stored.host &&
    emailInputs.port === stored.port &&
    emailInputs.username === stored.username &&
    emailInputs.secure === stored.secure
  if (!connectionMatches) {
    throw new HTTPError(
      "IMAP password is required when connection details change",
      400
    )
  }

  return {
    ...emailInputs,
    password: stored.password,
  }
}

export async function testEmailConnection(
  ctx: UserCtx<TestEmailConnectionRequest, TestEmailConnectionResponse>
) {
  try {
    await testConnection(await hydrateEmailConnectionPassword(ctx.request.body))
    ctx.body = { valid: true }
  } catch (err: any) {
    ctx.body = {
      valid: false,
      message: err?.message || "Unable to connect to IMAP server",
    }
  }
}

/*********************
 *                   *
 *   API FUNCTIONS   *
 *                   *
 *********************/

export async function trigger(
  ctx: UserCtx<TriggerAutomationRequest, TriggerAutomationResponse>
) {
  const db = context.getWorkspaceDB()
  let automation = await db.get<Automation>(ctx.params.id)

  let hasCollectStep = sdk.automations.utils.checkForCollectStep(automation)
  if (hasCollectStep && (await features.isSyncAutomationsEnabled())) {
    try {
      const response = await triggers.externalTrigger(
        automation,
        {
          fields: ctx.request.body.fields,
          user: sdk.users.getUserContextBindings(ctx.user),
          triggeredBy: sdk.platformActions.getUserOrigin(ctx.user),
          timeout:
            ctx.request.body.timeout * 1000 || env.AUTOMATION_THREAD_TIMEOUT,
        },
        { getResponses: true }
      )

      if (!("steps" in response)) {
        ctx.throw(400, "Unable to collect response")
      }

      let collectedValue = response.steps.find(
        step => step.stepId === AutomationActionStepId.COLLECT
      )
      ctx.body = collectedValue?.outputs ?? {
        success:
          response.status === AutomationStatus.SUCCESS ||
          response.status === AutomationStatus.STOPPED,
      }
    } catch (err: any) {
      if (err.message) {
        ctx.throw(400, err.message)
      } else {
        throw err
      }
    }
  } else {
    await triggers.externalTrigger(automation, {
      ...ctx.request.body,
      appId: ctx.appId,
      user: sdk.users.getUserContextBindings(ctx.user),
      triggeredBy: sdk.platformActions.getUserOrigin(ctx.user),
    })
    ctx.body = {
      message: `Automation ${automation._id} has been triggered.`,
    }
  }
}

function prepareTestInput(input: TestAutomationRequest) {
  // prepare the test parameters
  if (input.id && input.row) {
    input.row._id = input.id
  }
  if (input.revision && input.row) {
    input.row._rev = input.revision
  }
  return input
}

export async function test(
  ctx: UserCtx<
    TestAutomationRequest & { async?: boolean },
    TestAutomationResponse | { message: string }
  >
) {
  const db = context.getWorkspaceDB()
  const automation = await db.tryGet<Automation>(ctx.params.id)
  if (!automation) {
    ctx.throw(404, `Automation ${ctx.params.id} not found`)
  }

  const { request, appId } = ctx
  const { body } = request
  const query = ctx.request.query as Record<string, unknown>
  const bodyAsync = body?.async
  const asyncFlag =
    isQsTrue(String(query?.async)) || isQsTrue(String(bodyAsync))

  const { async: _async, previewRoleId, ...testBody } = body

  let testUser = ctx.user
  if (previewRoleId !== undefined) {
    if (!users.isAdminOrBuilder(ctx.user, appId)) {
      throw new HTTPError(
        "Only builders or admins can select a preview role",
        403
      )
    }
    if (typeof previewRoleId !== "string") {
      throw new HTTPError("Preview role must be a string", 400)
    }
    const previewRole = await roles.getRole(previewRoleId)
    if (!previewRole?._id) {
      throw new HTTPError("Preview role not found", 400)
    }
    testUser = {
      ...ctx.user,
      roleId: previewRole._id,
    }

    if (coreSdk.automations.isAppAction(automation)) {
      const canExecute = await sdk.permissions.canRoleAccessResource({
        roleId: previewRole._id,
        resourceId: automation._id!,
        permissionType: PermissionType.AUTOMATION,
        permissionLevel: PermissionLevel.EXECUTE,
      })
      if (!canExecute) {
        throw new HTTPError(
          "The selected role does not have permission to run this automation",
          400
        )
      }
    }
  }

  let table: Table | undefined
  if (coreSdk.automations.isRowAction(automation) && testBody.row?.tableId) {
    table = await sdk.tables.getTable(testBody.row?.tableId)
    if (!table) {
      throw new HTTPError("Table not found", 404)
    }
  }

  type ProgressEventInput = Omit<
    AutomationTestProgressEvent,
    "automationId" | "appId"
  >

  const emitProgress = (event: ProgressEventInput) => {
    const payload: AutomationTestProgressEvent = {
      ...event,
      result: sanitizeAutomationTestResult(event.result),
      automationId: automation._id!,
      appId,
    }
    recordTestProgress(appId, automation._id!, payload, ctx.user._id)
    builderSocket?.emitToRoom(
      ctx,
      ctx.appId,
      BuilderSocketEvent.AutomationTestProgress,
      payload,
      { includeOriginator: true }
    )
  }

  const runTest = async () => {
    const occurredAt = new Date().getTime()
    const result = await withTestFlag(automation._id!, async () => {
      await updateTestHistory(automation, { ...testBody, occurredAt })
      const input = prepareTestInput(testBody)
      const user = sdk.users.getUserContextBindings(testUser)
      // The developer who ran Test, regardless of the preview role or the
      // configured trigger
      const triggeredBy = sdk.platformActions.getUserOrigin(ctx.user)
      return await triggers.externalTrigger(
        { ...automation, disabled: false },
        {
          ...{ ...input, ...(table ? { table } : {}) },
          appId,
          user,
          triggeredBy,
        },
        { getResponses: true, onProgress: emitProgress, isTestRun: true }
      )
    })
    await events.automation.tested(automation)
    const sanitizedResult = sanitizeAutomationTestResult(result)
    emitProgress({
      status: "complete",
      occurredAt: Date.now(),
      result: sanitizedResult,
    })
    return sanitizedResult
  }

  clearTestProgress(appId, automation._id!, ctx.user._id)

  if (asyncFlag) {
    ctx.status = 202
    ctx.body = { message: "Automation test started" }
    runTest().catch(err => {
      emitProgress({
        status: "error",
        occurredAt: Date.now(),
        message: err?.message || "Automation test failed",
      })
    })
    return
  }

  ctx.body = (await runTest()) as TestAutomationResponse
}

export async function testStatus(ctx: UserCtx<void, unknown>) {
  const automationId = ctx.params.id
  const status = getTestProgress(ctx.appId, automationId, ctx.user._id)
  ctx.body = status || {}
}
