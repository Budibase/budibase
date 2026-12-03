import {
  AutomationActionStepId,
  AutomationIOType,
  AutomationStepDefinition,
  AutomationStepType,
} from "@budibase/types"

export const definition: AutomationStepDefinition = {
  name: "Transaction",
  icon: "database",
  tagline: "Commit SQL row changes together",
  description:
    "Run Create Row and Update Row steps on one external SQL datasource. If any step fails, the group rolls back.",
  stepId: AutomationActionStepId.TRANSACTION,
  internal: true,
  features: {},
  inputs: { children: [] },
  schema: {
    inputs: { properties: {} },
    outputs: {
      properties: {
        success: {
          type: AutomationIOType.BOOLEAN,
          description: "Whether the transaction committed",
        },
        error: {
          type: AutomationIOType.STRING,
          description: "The transaction failure",
        },
      },
      required: ["success"],
    },
  },
  type: AutomationStepType.LOGIC,
}
