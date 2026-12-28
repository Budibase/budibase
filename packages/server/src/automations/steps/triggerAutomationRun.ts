import { context } from "@budibase/backend-core"
import { features } from "@budibase/pro"
import {
  Automation,
  AutomationStatus,
  TriggerAutomationStepInputs,
  TriggerAutomationStepOutputs,
} from "@budibase/types"
import env from "../../environment"
import sdk from "../../sdk"
import * as triggers from "../triggers"

export async function run({
  inputs,
  isTestRun,
  context: automationContext,
  automationId: parentAutomationId,
  automationName: parentAutomationName,
}: {
  inputs: TriggerAutomationStepInputs
  isTestRun?: boolean
  context: Record<string, any>
  automationId?: string
  automationName?: string
}): Promise<TriggerAutomationStepOutputs> {
  const { automationId, ...fieldParams } = inputs.automation

  if (await features.isTriggerAutomationRunEnabled()) {
    if (!inputs.automation.automationId) {
      return {
        success: false,
        status: AutomationStatus.ERROR,
      }
    } else {
      const db = context.getWorkspaceDB()
      let automation = await db.tryGet<Automation>(
        inputs.automation.automationId
      )
      if (!automation) {
        return {
          success: false,
          status: AutomationStatus.ERROR,
        }
      }
      let timeout = env.AUTOMATION_THREAD_TIMEOUT
      if (inputs.timeout !== undefined) {
        timeout = inputs.timeout * 1000
      }

      // The inherited user keeps the parent's permissions and bindings, but
      // the child run was started by the parent automation, even in a test
      const triggeredBy = sdk.platformActions.getAutomationOrigin({
        automationId: parentAutomationId,
        automationName: parentAutomationName,
      })
      const response = await triggers.externalTrigger(
        automation,
        {
          fields: { ...fieldParams },
          timeout,
          user: automationContext.user,
          triggeredBy,
        },
        { getResponses: true, isTestRun }
      )

      if (triggers.isAutomationResults(response)) {
        const isSuccessStatus =
          response.status === AutomationStatus.SUCCESS ||
          response.status === AutomationStatus.STOPPED
        const [trigger, ...actionSteps] = response.steps
        return {
          success: isSuccessStatus,
          value: [
            { id: trigger.id, stepId: trigger.stepId },
            ...actionSteps.map(({ id, stepId, outputs }) => ({
              id,
              stepId,
              outputs,
            })),
          ],
          status: response.status,
        }
      } else {
        throw new Error("Automation did not have a collect block")
      }
    }
  } else {
    return {
      success: false,
      status: AutomationStatus.ERROR,
    }
  }
}
