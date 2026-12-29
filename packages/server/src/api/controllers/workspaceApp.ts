import {
  Ctx,
  DocumentType,
  FetchWorkspaceAppResponse,
  FindWorkspaceAppResponse,
  InsertWorkspaceAppRequest,
  InsertWorkspaceAppResponse,
  UpdateWorkspaceAppRequest,
  UpdateWorkspaceAppResponse,
  WorkspaceApp,
  WorkspaceAppResponse,
} from "@budibase/types"
import sdk from "../../sdk"
import { assertDocumentIdType } from "../../utilities/documentId"

function toWorkspaceAppResponse(
  workspaceApp: WorkspaceApp
): WorkspaceAppResponse {
  return {
    _id: workspaceApp._id!,
    _rev: workspaceApp._rev!,
    name: workspaceApp.name,
    url: workspaceApp.url,
    navigation: workspaceApp.navigation,
    theme: workspaceApp.theme,
    customTheme: workspaceApp.customTheme,
    isDefault: workspaceApp.isDefault,
    createdAt: workspaceApp.createdAt as string,
    updatedAt: workspaceApp.updatedAt!,
    disabled: workspaceApp.disabled,
    projectIds: workspaceApp.projectIds,
  }
}

export async function fetch(ctx: Ctx<void, FetchWorkspaceAppResponse>) {
  const workspaceApps = await sdk.workspaceApps.fetch()
  ctx.body = {
    workspaceApps: workspaceApps.map(toWorkspaceAppResponse),
  }
}

export async function duplicate(
  ctx: Ctx<void, InsertWorkspaceAppResponse, { id: string }>
) {
  const { id } = ctx.params
  const { workspaceApp, duplicatedApp } =
    await sdk.workspaceApps.duplicateById(id)

  ctx.message = `App ${workspaceApp.name} duplicated successfully.`
  ctx.body = { workspaceApp: toWorkspaceAppResponse(duplicatedApp) }
  ctx.status = 201
}

export async function find(
  ctx: Ctx<void, FindWorkspaceAppResponse, { id: string }>
) {
  const { id } = ctx.params
  const workspaceApp = await sdk.workspaceApps.get(id)
  if (!workspaceApp) {
    ctx.throw(404)
  }

  ctx.body = toWorkspaceAppResponse(workspaceApp)
}

export async function create(
  ctx: Ctx<InsertWorkspaceAppRequest, InsertWorkspaceAppResponse>
) {
  const { body } = ctx.request
  const { savedResource: workspaceApp, projectAssignment } =
    await sdk.workspaceApps.createFromRequest(body)

  ctx.status = 201
  ctx.body = {
    projectAssignment,
    workspaceApp: toWorkspaceAppResponse(workspaceApp),
  }
}

export async function edit(
  ctx: Ctx<UpdateWorkspaceAppRequest, UpdateWorkspaceAppResponse>
) {
  const { body } = ctx.request

  assertDocumentIdType(body._id, DocumentType.WORKSPACE_APP)

  if (ctx.params.id !== body._id) {
    ctx.throw(400, "Path and body ids do not match")
  }

  const { savedResource: workspaceApp, projectAssignment } =
    await sdk.workspaceApps.updateFromRequest(body)

  ctx.body = {
    projectAssignment,
    workspaceApp: toWorkspaceAppResponse(workspaceApp),
  }
}

export async function remove(ctx: Ctx<void, void>) {
  const { id, rev } = ctx.params

  assertDocumentIdType(id, DocumentType.WORKSPACE_APP)

  await sdk.workspaceApps.remove(id, rev)
  ctx.status = 204
}
