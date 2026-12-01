import { Table } from "@budibase/types"
import type { UIMessage, LanguageModelUsage } from "ai"
import { SortOrder } from "../../../api"
import { EmptyFilterOption, SearchFilters } from "../../../sdk"
import { DurationType } from "../../../shared"
import type { UISearchFilter } from "../../../api"
import type { RestTemplateId } from "../../../ui/rest"
import { HttpMethod } from "../query"
import { Row, RowAttachment } from "../row"
import {
  LoopStepType,
  EmailAttachment,
  AutomationResults,
  AutomationStepResult,
  SupportedFileType,
} from "./automation"
import { AutomationStep } from "./schema"
import type { EscalationRecipient, EscalationResponse } from "../escalation"
import type { ToolExecutionPrincipal } from "../../global/agents"
import type { JSONValue } from "../../../core"
import type { FunctionError, FunctionRunStatus } from "../../../sdk/functions"

export enum FilterCondition {
  EQUAL = "EQUAL",
  NOT_EQUAL = "NOT_EQUAL",
  GREATER_THAN = "GREATER_THAN",
  LESS_THAN = "LESS_THAN",
}

export type BaseAutomationOutputs = {
  success?: boolean
  response?: {
    [key: string]: any
    message?: string
  }
}
export type ExternalAppStepOutputs = {
  httpStatus?: number
  response: string
  success: boolean
}

export type JSONEditorInput<T> = {
  value?: T | string
}

export type BashStepInputs = {
  command: string
  args?: string[] | JSONEditorInput<string[]>
}

export type BashStepOutputs = BaseAutomationOutputs & {
  stdout?: string
}

export type CollectStepInputs = {
  collection: string
}

export type CollectStepOutputs = BaseAutomationOutputs & {
  value?: any
}

export type CreateRowStepInputs = {
  row: Row
}

export type CreateRowStepOutputs = BaseAutomationOutputs & {
  row?: Row
  id?: string
  revision?: string
}

export type DelayStepInputs = {
  time: number
  unit?: DurationType
}

export type DelayStepOutputs = BaseAutomationOutputs

export type DeleteRowStepInputs = {
  tableId: string
  id: string
  revision?: string
}

export type DeleteRowStepOutputs = BaseAutomationOutputs & {
  row?: Row
}

export type DiscordStepInputs = {
  url: string
  username?: string
  avatar_url?: string
  content: string
}

export type ExecuteQueryStepInputs = {
  query: {
    queryId: string
    [key: string]: any
  }
  continueOnError?: boolean
}

export type ExecuteQueryStepOutputs = BaseAutomationOutputs & {
  info?: any
}

export interface ExecuteFunctionStepInputs {
  functionId: string
  inputs: Record<string, JSONValue>
  continueOnError?: boolean
}

export interface ExecuteFunctionStepOutputs {
  success: boolean
  status: FunctionRunStatus
  output?: Record<string, JSONValue>
  error?: FunctionError
}

export type APIRequestStepInputs = {
  query: {
    queryId: string
    [key: string]: any
  }
  restTemplateId?: RestTemplateId
  continueOnError?: boolean
}

export type APIRequestStepOutputs = BaseAutomationOutputs & {
  info?: any
}

export type ExecuteScriptStepInputs = {
  code: string
}

export type ExecuteScriptStepOutputs = BaseAutomationOutputs & {
  value?: string
}

export type ExtractStateStepInputs = {
  key: string
  value: string
}

export type ExtractStateStepOutputs = BaseAutomationOutputs & {
  value?: string
}

export type FilterStepInputs = {
  field: any
  condition: FilterCondition
  value: any
  notify?: boolean
}

export type FilterStepOutputs = BaseAutomationOutputs & {
  result: boolean
  refValue?: any
  comparisonValue?: any
}

export type LoopStepInputs = {
  option: LoopStepType
  binding: any
  iterations?: number
  failure?: string
}

export type LoopStepOutputs = {
  items: AutomationStepResult[]
  success: boolean
  iterations: number
  status?: string
}

export type BranchStepInputs = {
  branches: Branch[]
  children?: Record<string, AutomationStep[]>
}

export type Branch = {
  id: any
  name: string
  condition: BranchSearchFilters
  conditionUI?: UISearchFilter | null
}

export type BranchSearchFilters = SearchFilters

export type MakeIntegrationInputs = {
  url: string
  body: any
}

export type n8nStepInputs = {
  url: string
  method?: HttpMethod
  authorization: string
  body: any
}

export type OpenAIStepInputs = {
  prompt: string
  model: Model
}

export type ClassifyContentStepInputs = {
  inputType: string
  textInput: string
  categoryItems: Array<{
    category: string
  }>
}

export type ClassifyContentStepOutputs = {
  category?: string
  success: boolean
  response?: string
}

export type PromptLLMStepInputs = {
  prompt: string
  model: Model
}

export type PromptLLMStepOutputs = {
  response?: string
  success: boolean
}

export type TranslateStepInputs = {
  text: string
  language: string
}

export type TranslateStepOutputs = {
  response?: string
  success: boolean
}

export type SummariseStepInputs = {
  text: string
  length?: SummariseLength
}

export type SummariseStepOutputs = {
  response?: string
  success: boolean
}

export type GenerateTextStepInputs = {
  contentType: string
  instructions: string
}

export type GenerateTextStepOutputs = {
  success: boolean
  response?: string
}

export type ExtractFileDataStepInputs =
  | {
      file: string
      source: "URL"
      fileType: SupportedFileType
      schema: Record<string, unknown>
    }
  | {
      file: RowAttachment | string
      source: "Attachment"
      fileType?: SupportedFileType
      schema: Record<string, unknown>
    }
export type ExtractFileDataStepOutputs = {
  success: boolean
  data: Record<string, any>
  response?: string
}

export type AgentStepInputs = {
  agentId: string
  prompt: string
  executionPrincipal?: ToolExecutionPrincipal
  useStructuredOutput?: boolean
  outputSchema?: Record<string, any>
}

export type AgentStepOutputs = {
  success: boolean
  response?: string
  message?: UIMessage
  sessionId?: string
  usage?: LanguageModelUsage
  output?: Record<string, any>
}

export type LoopV2StepInputs = {
  option: LoopStepType
  binding: any
  iterations?: number
  failure?: string
  children?: AutomationStep[]
  resultOptions?: {
    maxStoredIterations?: number
    storeFullResults?: boolean
    summarizeOnly?: boolean
  }
}

export interface LoopSummary {
  totalProcessed: number
  successCount: number
  failureCount: number
  firstFailure?: { iteration: number; error: string }
}

export type LoopV2StepOutputs = {
  success: boolean
  iterations: number
  status?: string
  summary: LoopSummary
  items?: Record<string, AutomationStepResult[]>
  recentItems?: Record<string, AutomationStepResult[]>
  nestedSummaries?: Record<string, LoopSummary[]>
}

export enum Model {
  GPT_35_TURBO = "gpt-3.5-turbo",
  // will only work with api keys that have access to the GPT4 API
  GPT_4 = "gpt-4",
  GPT_4O = "gpt-4o",
  GPT_4O_MINI = "gpt-4o-mini",
  GPT_5_MINI = "gpt-5-mini",
  GPT_5 = "gpt-5",
  GPT_5_NANO = "gpt-5-nano",
}

export enum SummariseLength {
  SHORT = "short",
  MEDIUM = "medium",
  LONG = "long",
}

export type OpenAIStepOutputs = Omit<BaseAutomationOutputs, "response"> & {
  response?: string | null
}

export type QueryRowsStepInputs = {
  tableId: string
  filters?: SearchFilters
  "filters-def"?: any
  sortColumn?: string
  sortOrder?: SortOrder
  limit?: number
  onEmptyFilter?: EmptyFilterOption
}

export type QueryRowsStepOutputs = BaseAutomationOutputs & {
  rows?: Row[]
}

export type GetRowStepInputs = {
  tableId: string
  rowId?: string
  filters?: SearchFilters
  "filters-def"?: any
  sortColumn?: string
  sortOrder?: SortOrder
  onEmptyFilter?: EmptyFilterOption
}

export type GetRowStepOutputs = BaseAutomationOutputs & {
  row?: Row | null
}

export type SmtpEmailStepInputs = {
  to: string
  from?: string
  replyTo?: string
  subject: string
  contents: string
  cc: string
  bcc: string
  addInvite?: boolean
  startTime: Date
  endTime: Date
  summary: string
  location?: string
  url?: string
  attachments?: EmailAttachment[]
}

export type SmtpEmailStepOutputs = BaseAutomationOutputs
export type ServerLogStepInputs = {
  text: string
}

export type ServerLogStepOutputs = BaseAutomationOutputs & {
  message: string
}
export type SlackStepInputs = {
  url: string
  text: string
}

export type TriggerAutomationStepInputs = {
  automation: {
    automationId: string
  }
  timeout?: number
  continueOnError?: boolean
}

export type TriggerAutomationStepOutputs = BaseAutomationOutputs & {
  value?: AutomationResults["steps"]
  status: AutomationResults["status"]
}

export type UpdateRowStepInputs = {
  meta: Record<string, any>
  row: Row
  rowId: string
}

export type UpdateRowStepOutputs = BaseAutomationOutputs & {
  row?: Row
  id?: string
  revision?: string
}

export type ZapierStepInputs = {
  url: string
  body: any
}

export type ZapierStepOutputs = Omit<ExternalAppStepOutputs, "response"> & {
  response: string
}

export enum RequestType {
  POST = "POST",
  GET = "GET",
  PUT = "PUT",
  DELETE = "DELETE",
  PATCH = "PATCH",
}

export type OutgoingWebhookStepInputs = {
  requestMethod: RequestType
  url: string
  requestBody: string
  headers: string | Record<string, string>
}

export type AppActionTriggerOutputs = {
  fields: object
}

export type CronTriggerInputs = {
  cron: string
  timezone?: string
}

export enum EmailTriggerAuthType {
  PASSWORD = "password",
  OAUTH2 = "oauth2",
}

export interface EmailTriggerInputs {
  host: string
  port: number
  secure: boolean
  username: string
  authType?: EmailTriggerAuthType
  password?: string
  datasourceId?: string
  authConfigId?: string
  mailbox?: string
}

export type CronTriggerOutputs = {
  timestamp: number
}

export type EmailTriggerOutputs = {
  from: string
  to: string
  cc: string[]
  subject?: string
  sentAt?: string
  bodyText?: string
  bodyTextTruncated: boolean
  bodyHtml?: string
  bodyHtmlTruncated: boolean
}

export type RowDeletedTriggerInputs = {
  tableId: string
}

export type RowDeletedTriggerOutputs = {
  row: Row
}

export type RowCreatedTriggerInputs = {
  tableId: string
  filters?: SearchFilters
}

export type RowCreatedTriggerOutputs = {
  row: Row
  id: string
  revision: string
}

export type RowUpdatedTriggerInputs = {
  tableId: string
  filters?: SearchFilters
}

export type RowUpdatedTriggerOutputs = {
  row: Row
  id: string
  revision?: string
  oldRow?: Row
}

export type WebhookTriggerInputs = {
  schemaUrl: string
  triggerUrl: string
}

export type WebhookTriggerOutputs = Record<string, any> & {
  body: Record<string, any>
}

export type RowActionTriggerInputs = {
  tableId: string
  rowActionId: string
}

export type RowActionTriggerOutputs = {
  row: Row
  id: string
  revision?: string
  table: Table
}

export type EscalationStepInputs = {
  message: string
  delay: number
  operationId?: string
  agentId?: string
  notifications?: { recipients?: EscalationRecipient[] }
  resolutionStrategy?: string
}

export type EscalationStepOutputs = {
  success: boolean
  escalationId?: string
  resolution?: "pending" | "resolved" | "expired" | "cancelled"
  resolvedAt?: string
  response?: EscalationResponse
}
