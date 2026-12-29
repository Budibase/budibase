import type {
  CreateAgentRequest,
  UpdateAgentRequest,
  RequiredKeys,
  CreateAgentOperationRequest,
  UpdateAgentOperationRequest,
} from "@budibase/types"
import sdk from "../../.."

export const createFromRequest = async ({
  body,
  createdBy,
}: {
  body: CreateAgentRequest
  createdBy: string
}) => {
  const save = await sdk.ai.agents.prepareCreate({
    name: body.name,
    description: body.description,
    aiconfig: body.aiconfig,
    goal: body.goal,
    icon: body.icon,
    iconColor: body.iconColor,
    live: body.live,
    _deleted: false,
    createdBy,
    allowConversationAttachments: body.allowConversationAttachments,
    MSTeamsIntegration: body.MSTeamsIntegration,
    slackIntegration: body.slackIntegration,
  })

  return await sdk.projects.saveWithProjectAssignments(async () => {
    const projectIds = await sdk.projects.resolveProjectIds(body.projectIds)

    const agent = await save(projectIds)
    return { savedResource: agent }
  })
}

export const updateFromRequest = async (body: UpdateAgentRequest) => {
  const existing = await sdk.ai.agents.getOrThrow(body._id)
  const updateRequest: RequiredKeys<UpdateAgentRequest> = {
    _id: body._id,
    _rev: body._rev,
    name: body.name,
    description: body.description,
    aiconfig: body.aiconfig,
    projectIds: body.projectIds,
    goal: body.goal,
    icon: body.icon,
    iconColor: body.iconColor,
    live: body.live,
    publishedAt: undefined,
    allowConversationAttachments:
      body.allowConversationAttachments ??
      existing.allowConversationAttachments,
    MSTeamsIntegration: body.MSTeamsIntegration,
    slackIntegration: body.slackIntegration,
  }

  const save = await sdk.ai.agents.prepareUpdate({
    existing,
    agent: { ...existing, ...updateRequest },
  })
  return await sdk.projects.saveWithProjectAssignments(async () => {
    const projectIds = await sdk.projects.resolveUpdatedProjectIds({
      projectIds: body.projectIds,
      currentProjectIds: existing.projectIds,
    })

    const agent = await save(projectIds)
    return { previousResource: existing, savedResource: agent }
  })
}

export const duplicateById = async ({
  agentId,
  createdBy,
}: {
  agentId: string
  createdBy: string
}) =>
  sdk.projects.doWithProjectAssignmentsLock(async () => {
    const sourceAgent = await sdk.ai.agents.getOrThrow(agentId)
    return await sdk.ai.agents.duplicate(sourceAgent, createdBy)
  })

export const createOperationFromRequest = async ({
  agentId,
  body,
}: {
  agentId: string
  body: CreateAgentOperationRequest
}) =>
  sdk.projects.saveWithProjectAssignments(async () => {
    const existing = await sdk.ai.agents.getOrThrow(agentId)

    const agent = await sdk.ai.agents.createOperation(agentId, {
      id: body.id,
      name: body.name,
      live: body.live ?? false,
      promptInstructions: body.promptInstructions,
      enabledTools: body.enabledTools,
      approvalPolicies: body.approvalPolicies,
      allowKnowledgeSourceDownload: body.allowKnowledgeSourceDownload ?? true,
    })
    return { previousResource: existing, savedResource: agent }
  })

export const updateOperationFromRequest = async ({
  agentId,
  operationId,
  body,
}: {
  agentId: string
  operationId: string
  body: UpdateAgentOperationRequest
}) =>
  sdk.projects.saveWithProjectAssignments(async () => {
    const existing = await sdk.ai.agents.getOrThrow(agentId)
    const agent = await sdk.ai.agents.updateOperation(
      agentId,
      operationId,
      body
    )
    return { previousResource: existing, savedResource: agent }
  })
