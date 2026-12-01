import type { CustomRestTemplateId } from "@budibase/types"
import {
  DocumentType,
  InternalTable,
  SEPARATOR,
  WORKSPACE_PREFIX,
} from "../constants"
import { newid } from "./newid"

/**
 * Generates a new workspace ID.
 * @returns The new workspace ID which the workspace doc can be stored under.
 */
export const generateWorkspaceID = (tenantId?: string | null) => {
  let id = WORKSPACE_PREFIX
  if (tenantId) {
    id += `${tenantId}${SEPARATOR}`
  }
  return `${id}${newid()}`
}

/**
 * Generates a new table ID.
 * @returns The new table ID which the table doc can be stored under.
 */
export function generateTableID() {
  return `${DocumentType.TABLE}${SEPARATOR}${newid()}`
}

/**
 * Gets a new row ID for the specified table.
 * @param tableId The table which the row is being created for.
 * @param id If an ID is to be used then the UUID can be substituted for this.
 * @returns The new ID which a row doc can be stored under.
 */
export function generateRowID(tableId: string, id?: string) {
  id = id || newid()
  return `${DocumentType.ROW}${SEPARATOR}${tableId}${SEPARATOR}${id}`
}

/**
 * Generates a new global user ID.
 * @returns The new user ID which the user doc can be stored under.
 */
export function generateGlobalUserID(id?: string) {
  return `${DocumentType.USER}${SEPARATOR}${id || newid()}`
}

const isGlobalUserIDRegex = new RegExp(`^${DocumentType.USER}${SEPARATOR}.+`)
export function isGlobalUserID(id: string) {
  return isGlobalUserIDRegex.test(id)
}

/**
 * Generates a new user ID based on the passed in global ID.
 * @param globalId The ID of the global user.
 * @returns The new user ID which the user doc can be stored under.
 */
export function generateUserMetadataID(globalId: string) {
  return generateRowID(InternalTable.USER_METADATA, globalId)
}

/**
 * Breaks up the ID to get the global ID.
 */
export function getGlobalIDFromUserMetadataID(id: string) {
  const prefix = `${DocumentType.ROW}${SEPARATOR}${InternalTable.USER_METADATA}${SEPARATOR}`
  if (!id || !id.includes(prefix)) {
    return id
  }
  return id.split(prefix)[1]
}

/**
 * Generates a template ID.
 * @param ownerId The owner/user of the template, this could be global or a workspace level.
 */
export function generateTemplateID(ownerId: string) {
  return `${DocumentType.TEMPLATE}${SEPARATOR}${ownerId}${SEPARATOR}${newid()}`
}

export function generateAppUserID(prodWorkspaceId: string, userId: string) {
  return `${prodWorkspaceId}${SEPARATOR}${userId}`
}

/**
 * Generates a new role ID.
 * @returns The new role ID which the role doc can be stored under.
 */
export function generateRoleID(name: string) {
  const prefix = `${DocumentType.ROLE}${SEPARATOR}`
  if (name.startsWith(prefix)) {
    return name
  }
  return `${prefix}${name}`
}

/**
 * Utility function to be more verbose.
 */
export function prefixRoleID(name: string) {
  return generateRoleID(name)
}

/**
 * Generates a new dev info document ID - this is scoped to a user.
 * @returns The new dev info ID which info for dev (like api key) can be stored under.
 */
export const generateDevInfoID = (userId: string) => {
  return `${DocumentType.DEV_INFO}${SEPARATOR}${userId}`
}

/**
 * Generates a new plugin ID - to be used in the global DB.
 * @returns The new plugin ID which a plugin metadata document can be stored under.
 */
export const generatePluginID = (name: string) => {
  return `${DocumentType.PLUGIN}${SEPARATOR}${name}`
}

export const generateOAuth2LogID = (id: string) => {
  return `${DocumentType.OAUTH2_CONFIG_LOG}${SEPARATOR}${id}`
}

export const generateAgentID = () => {
  return `${DocumentType.AGENT}${SEPARATOR}${newid()}`
}

export const generateChatConversationID = () => {
  return `${DocumentType.CHAT_CONVERSATION}${SEPARATOR}${newid()}`
}

export const generateAgentRequestID = (id = newid()) => {
  return `${DocumentType.AGENT_REQUEST}${SEPARATOR}${id}`
}

export const generateRequestID = (id = newid()) => {
  return `${DocumentType.REQUEST}${SEPARATOR}${id}`
}

export const getAgentTestSuiteID = (agentId: string) => {
  return `${DocumentType.AGENT_TEST_SUITE}${SEPARATOR}${agentId}`
}

export const getAgentTestRunID = (agentId: string, runId: string) => {
  return `${getAgentTestSuiteID(agentId)}${SEPARATOR}${DocumentType.AGENT_TEST_RUN}${SEPARATOR}${runId}`
}

export const generateAgentToolSourceID = () => {
  return `${DocumentType.AGENT_TOOL_SOURCE}${SEPARATOR}${newid()}`
}

export const generateAgentKnowledgeSourceSyncStateID = (
  agentId: string,
  sourceId: string
) => {
  return `${DocumentType.AGENT_KNOWLEDGE_SOURCE_SYNC_STATE}${SEPARATOR}${agentId}${SEPARATOR}${encodeURIComponent(sourceId)}`
}

export const generateAgentKnowledgeSourceConnectionID = () => {
  return `${DocumentType.AGENT_KNOWLEDGE_SOURCE_CONNECTION}${SEPARATOR}${newid()}`
}

export const generateKnowledgeBaseFileID = (knowledgeBaseId: string) => {
  return `${DocumentType.KNOWLEDGE_BASE_FILE}${SEPARATOR}${knowledgeBaseId}${SEPARATOR}${newid()}`
}
const isKnowledgeBaseFileIDRegex = new RegExp(
  `^${DocumentType.KNOWLEDGE_BASE_FILE}${SEPARATOR}.+`
)
export const isKnowledgeBaseFileID = (id: string) => {
  return isKnowledgeBaseFileIDRegex.test(id)
}

export const generateAIConfigID = (id = newid()) => {
  return `${DocumentType.AI_CONFIG}${SEPARATOR}${id}`
}

export const getLiteLLMKeyID = () => {
  return `${DocumentType.LITELLM_KEY}${SEPARATOR}config`
}

export const generateWorkspaceAppID = () => {
  return `${DocumentType.WORKSPACE_APP}${SEPARATOR}${newid()}`
}

export const generateWorkspaceFavouriteID = () => {
  return `${DocumentType.WORKSPACE_FAVOURITE}${SEPARATOR}${newid()}`
}

export const generateProjectID = () => {
  return `${DocumentType.PROJECT}${SEPARATOR}${newid()}`
}

export const generateFunctionID = () => {
  return `${DocumentType.FUNCTION}${SEPARATOR}${newid()}`
}

export const generateFunctionRunLogID = (runId: string) => {
  return `${DocumentType.FUNCTION_RUN_LOG}${SEPARATOR}${runId}`
}

export const generateKnowledgeBaseID = () => {
  return `${DocumentType.KNOWLEDGE_BASE}${SEPARATOR}${newid()}`
}

export const generateRestTemplateID = (): CustomRestTemplateId => {
  return `${DocumentType.REST_TEMPLATE}${SEPARATOR}${newid()}`
}
