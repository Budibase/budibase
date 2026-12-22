import { automations } from "@budibase/shared-core"
import * as sendSmtpEmail from "./steps/sendSmtpEmail"
import * as createRow from "./steps/createRow"
import * as updateRow from "./steps/updateRow"
import * as deleteRow from "./steps/deleteRow"
import * as executeScript from "./steps/executeScript"
import * as executeScriptV2 from "./steps/executeScriptV2"
import * as executeQuery from "./steps/executeQuery"
import * as apiRequest from "./steps/apiRequest"
import * as serverLog from "./steps/serverLog"
import * as discord from "./steps/discord"
import * as slack from "./steps/slack"
import * as zapier from "./steps/zapier"
import * as n8n from "./steps/n8n"
import * as make from "./steps/make"
import * as filter from "./steps/filter"
import * as delay from "./steps/delay"
import * as queryRow from "./steps/queryRows"
import * as getRow from "./steps/getRow"
import * as collect from "./steps/collect"
import * as triggerAutomationRun from "./steps/triggerAutomationRun"
import * as openai from "./steps/openai"
import * as bash from "./steps/bash"
import * as classifyText from "./steps/ai/classify"
import * as promptLLM from "./steps/ai/promptLLM"
import * as translate from "./steps/ai/translate"
import * as summarise from "./steps/ai/summarise"
import * as generate from "./steps/ai/generate"
import * as extract from "./steps/ai/extract"
import * as agent from "./steps/ai/agent"
import * as extractState from "./steps/extractState"

import env from "../environment"
import {
  PluginType,
  AutomationActionStepId,
  ActionImplementations,
  Hosting,
  ActionImplementation,
  AutomationStepDefinition,
  AutomationStepInputs,
  AutomationStepOutputs,
} from "@budibase/types"
import sdk from "../sdk"
import { getAutomationPlugin } from "../utilities/fileSystem"

type ActionImplType = ActionImplementations<Hosting.CLOUD> & {
  readonly EXECUTE_BASH?: typeof bash.run
}

const ACTION_IMPLS: ActionImplType = {
  get EXECUTE_BASH() {
    return env.isBashAutomationEnabled() ? bash.run : undefined
  },
  SEND_EMAIL_SMTP: sendSmtpEmail.run,
  CREATE_ROW: createRow.run,
  GET_ROW: getRow.run,
  UPDATE_ROW: updateRow.run,
  DELETE_ROW: deleteRow.run,
  QUERY_ROWS: queryRow.run,
  EXECUTE_SCRIPT: executeScript.run,
  EXECUTE_SCRIPT_V2: executeScriptV2.run,
  EXECUTE_QUERY: executeQuery.run,
  API_REQUEST: apiRequest.run,
  SERVER_LOG: serverLog.run,
  DELAY: delay.run,
  FILTER: filter.run,
  COLLECT: collect.run,
  TRIGGER_AUTOMATION_RUN: triggerAutomationRun.run,
  OPENAI: openai.run,
  CLASSIFY_CONTENT: classifyText.run,
  PROMPT_LLM: promptLLM.run,
  TRANSLATE: translate.run,
  SUMMARISE: summarise.run,
  GENERATE_TEXT: generate.run,
  EXTRACT_FILE_DATA: extract.run,
  AGENT: agent.run,
  EXTRACT_STATE: extractState.run,
  // these used to be lowercase step IDs, maintain for backwards compat
  discord: discord.run,
  slack: slack.run,
  zapier: zapier.run,
  integromat: make.run,
  n8n: n8n.run,
}

export const BUILTIN_ACTION_DEFINITIONS: Record<
  string,
  AutomationStepDefinition
> = {
  SEND_EMAIL_SMTP: automations.steps.sendSmtpEmail.definition,
  CREATE_ROW: automations.steps.createRow.definition,
  GET_ROW: automations.steps.getRow.definition,
  UPDATE_ROW: automations.steps.updateRow.definition,
  DELETE_ROW: automations.steps.deleteRow.definition,
  QUERY_ROWS: automations.steps.queryRows.definition,
  EXECUTE_SCRIPT: automations.steps.executeScript.definition,
  EXECUTE_SCRIPT_V2: automations.steps.executeScriptV2.definition,
  EXECUTE_QUERY: automations.steps.executeQuery.definition,
  API_REQUEST: automations.steps.apiRequest.definition,
  SERVER_LOG: automations.steps.serverLog.definition,
  DELAY: automations.steps.delay.definition,
  FILTER: automations.steps.filter.definition,
  LOOP: automations.steps.loop.definition,
  COLLECT: automations.steps.collect.definition,
  TRIGGER_AUTOMATION_RUN: automations.steps.triggerAutomationRun.definition,
  BRANCH: automations.steps.branch.definition,
  CLASSIFY_CONTENT: automations.steps.classifyText.definition,
  PROMPT_LLM: automations.steps.promptLLM.definition,
  TRANSLATE: automations.steps.translate.definition,
  SUMMARISE: automations.steps.summarise.definition,
  GENERATE_TEXT: automations.steps.generate.definition,
  EXTRACT_FILE_DATA: automations.steps.extract.definition,
  EXTRACT_STATE: automations.steps.extractState.definition,
  LOOP_V2: automations.steps.loopV2.definition,
  // these used to be lowercase step IDs, maintain for backwards compat
  discord: automations.steps.discord.definition,
  slack: automations.steps.slack.definition,
  zapier: automations.steps.zapier.definition,
  integromat: automations.steps.make.definition,
  n8n: automations.steps.n8n.definition,
}

if (env.SELF_HOSTED && env.isTest()) {
  BUILTIN_ACTION_DEFINITIONS["OPENAI"] = automations.steps.openai.definition
  BUILTIN_ACTION_DEFINITIONS["AGENT"] = automations.steps.agent.definition
}

export async function getActionDefinitions(): Promise<
  Record<keyof typeof AutomationActionStepId, AutomationStepDefinition>
> {
  // Create a shallow copy here to avoid mutating shared object
  const actionDefinitions: Record<string, AutomationStepDefinition> = {
    ...BUILTIN_ACTION_DEFINITIONS,
  }

  if (env.isBashAutomationEnabled()) {
    actionDefinitions.EXECUTE_BASH = automations.steps.bash.definition
  }

  if (env.SELF_HOSTED) {
    actionDefinitions["OPENAI"] = {
      ...automations.steps.openai.definition,
      deprecated: true,
    }
  }

  actionDefinitions["AGENT"] = automations.steps.agent.definition

  if (env.SELF_HOSTED) {
    const plugins = await sdk.plugins.fetch(PluginType.AUTOMATION)
    for (let plugin of plugins) {
      const schema = plugin.schema.schema as AutomationStepDefinition
      if (schema.stepId === AutomationActionStepId.EXECUTE_BASH) {
        continue
      }
      actionDefinitions[schema.stepId] = {
        ...schema,
        custom: true,
      }
    }
  }
  return actionDefinitions
}

/* istanbul ignore next */
export async function getAction<
  TStep extends AutomationActionStepId,
  TInputs = AutomationStepInputs<TStep>,
  TOutputs = AutomationStepOutputs<TStep>,
>(stepId: TStep): Promise<ActionImplementation<TInputs, TOutputs> | undefined> {
  // A disabled built-in must never fall through to a plugin with the same ID.
  if (Object.hasOwn(ACTION_IMPLS, stepId)) {
    return ACTION_IMPLS[stepId as keyof ActionImplType] as
      | ActionImplementation<TInputs, TOutputs>
      | undefined
  }

  // must be a plugin
  if (env.SELF_HOSTED) {
    const plugins = await sdk.plugins.fetch(PluginType.AUTOMATION)
    const found = plugins.find(plugin => plugin.schema.schema.stepId === stepId)
    if (!found) {
      throw new Error(`Unable to find action implementation for "${stepId}"`)
    }
    return (await getAutomationPlugin(found)).action
  }
}
