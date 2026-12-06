import { FeatureFlag, type FeatureFlags } from "@budibase/types"

export interface ActivityTab {
  label: string
  description: string
  url: string
  flag: FeatureFlag
}

export const ACTIVITY_TABS: ActivityTab[] = [
  {
    label: "Requests",
    description:
      "Follow each agent request from submission through escalation and approval.",
    url: "./requests",
    flag: FeatureFlag.AI_AGENT_ACTIVITY,
  },
  {
    label: "Actions",
    description:
      "Inspect individual executions, including agent runs, tool calls, automations, and steps.",
    url: "./actions",
    flag: FeatureFlag.PLATFORM_ACTIONS,
  },
]

export const getEnabledActivityTabs = (
  flags: Partial<FeatureFlags>
): ActivityTab[] => ACTIVITY_TABS.filter(tab => flags[tab.flag])
