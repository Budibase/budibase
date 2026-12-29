import { HTTPError } from "@budibase/backend-core"
import { sdk as coreSdk } from "@budibase/shared-core"
import {
  AutomationActionStepId,
  type Automation,
  type AutomationStep,
  type AutomationTrigger,
} from "@budibase/types"
import env from "../../../environment"
import { getValidProjectIdsForDuplication } from "../projects/utils"
import sdk from "../.."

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

export const createFromRequest = async ({
  automation,
  sourceAutomationId,
  restoringDeletedAutomation,
}: {
  automation: Automation
  sourceAutomationId?: string
  restoringDeletedAutomation: boolean
}) => {
  if (!restoringDeletedAutomation) {
    validateBashSteps({ automation })
  }
  const { createdAutomation, rowActionAutomation, projectAssignment } =
    await sdk.projects.doWithProjectAssignmentsLock(async () => {
      const sourceAutomation =
        sourceAutomationId && !restoringDeletedAutomation
          ? await sdk.automations.get(sourceAutomationId)
          : undefined
      automation.projectIds = sourceAutomation
        ? await getValidProjectIdsForDuplication(sourceAutomation.projectIds)
        : await sdk.projects.resolveProjectIds(automation.projectIds)

      let rowActionAutomation: Automation | undefined

      if (coreSdk.automations.isRowAction(automation)) {
        const { action, automation: initialAutomation } =
          await sdk.rowActions.create(
            automation.definition.trigger.inputs.tableId,
            {
              name: automation.name,
            }
          )
        rowActionAutomation = initialAutomation
        automation.definition.trigger.inputs.rowActionId = action.id
        automation._id = initialAutomation._id
        automation._rev = initialAutomation._rev
        automation.createdAt = initialAutomation.createdAt
      }

      const createdAutomation = await sdk.automations.persistCreate(automation)

      let projectAssignment
      // A history restore replays the saved snapshot, including its exclusions.
      if (!restoringDeletedAutomation) {
        projectAssignment = await sdk.projects.propagateSavedResource({
          previousResource: sourceAutomation,
          savedResource: createdAutomation,
        })
      }
      return { createdAutomation, rowActionAutomation, projectAssignment }
    })

  if (rowActionAutomation) {
    await sdk.automations.emitCreated(rowActionAutomation)
  }
  await sdk.automations.emitCreated(createdAutomation)
  return { createdAutomation, projectAssignment }
}

export const updateFromRequest = async (automation: Automation) => {
  const automationId = automation._id!
  const {
    savedResource: updatedAutomation,
    emitEvents,
    projectAssignment,
  } = await sdk.projects.saveWithProjectAssignments(async () => {
    const existingAutomation = await sdk.automations.get(automationId)
    validateBashSteps({ automation, existingAutomation })
    automation.projectIds = await sdk.projects.resolveUpdatedProjectIds({
      projectIds: automation.projectIds,
      currentProjectIds: existingAutomation.projectIds,
    })

    const change = await sdk.automations.persistUpdate(automation)
    return { previousResource: existingAutomation, ...change }
  })
  await emitEvents()
  return { updatedAutomation, projectAssignment }
}
