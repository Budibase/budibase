import type { DefaultContext, ExtendableContext, Request } from "koa"
import {
  Role,
  UserRoles,
  Account,
  Row,
  Table,
  UserBindings,
  User,
  UserSSO,
} from "../documents"
import { FeatureFlag, License } from "../sdk"
import type { File } from "formidable"
import { EventType } from "../core"
import { UserAgentContext } from "koa-useragent"

export enum LoginMethod {
  API_KEY = "api_key",
  COOKIE = "cookie",
}

export interface BBUploadedFile extends File {
  path?: File["filepath"]
  name?: File["originalFilename"]
  type?: File["mimetype"]
}

export type BBFiles = Record<string, BBUploadedFile | BBUploadedFile[]>

export interface ContextUser extends Omit<User & Partial<UserSSO>, "roles"> {
  globalId?: string
  license?: License
  userId?: string
  roleId?: string | null
  role?: Role
  roles?: UserRoles
  csrfToken?: string
  featureFlags?: FeatureFlag[]
  accountPortalAccess?: boolean
  account?: Account
  thirdPartyProfile?: object
}

/**
 * Add support for koa-body in context.
 */
export interface BBRequest<RequestBody> extends Omit<Request, "body"> {
  body: RequestBody
  files?: BBFiles
}

/**
 * Basic context with no user.
 */
export interface Ctx<
  RequestBody = any,
  ResponseBody = any,
  Params extends Record<string, any> = any,
> extends Omit<ExtendableContext, "request">,
    DefaultContext {
  params: Params
  request: BBRequest<RequestBody>
  body: ResponseBody
  userAgent: UserAgentContext["userAgent"]
  state: { nonce?: string; embedSSOWorkspaceId?: string }
}

/**
 * Authenticated context.
 */
export interface UserCtx<
  RequestBody = any,
  ResponseBody = any,
  Params extends Record<string, any> = any,
> extends Ctx<RequestBody, ResponseBody, Params> {
  user: ContextUser
  state: { nonce?: string; embedSSOWorkspaceId?: string }
  roleId?: string
  eventEmitter?: ContextEmitter
  loginMethod?: LoginMethod
}

/**
 * @deprecated: Use UserCtx / Ctx appropriately
 * Authenticated context.
 */
export interface BBContext extends Ctx {
  user?: ContextUser
}

export interface ContextEmitter {
  emitRow(values: {
    eventName: EventType.ROW_SAVE
    appId: string
    row: Row
    table: Table
    user: UserBindings
  }): void
  emitRow(values: {
    eventName: EventType.ROW_UPDATE
    appId: string
    row: Row
    table: Table
    oldRow: Row
    user: UserBindings
  }): void
  emitRow(values: {
    eventName: EventType.ROW_DELETE
    appId: string
    row: Row
    user: UserBindings
  }): void
  emitTable(
    eventName: EventType.TABLE_SAVE | EventType.TABLE_DELETE,
    appId: string,
    table?: Table
  ): void
}
