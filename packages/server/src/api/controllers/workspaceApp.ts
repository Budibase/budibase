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
import { projectAssignmentResult } from "../../utilities/projects"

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

async function duplicateUnlocked(
  ctx: Ctx<void, InsertWorkspaceAppResponse, { id: string }>
) {
  const { id } = ctx.params
  const workspaceApp = await sdk.workspaceApps.get(id)
  if (!workspaceApp) {
    ctx.throw(404)
  }

  const duplicatedApp = await sdk.workspaceApps.duplicate(workspaceApp)

  ctx.message = `App ${workspaceApp.name} duplicated successfully.`
  ctx.body = { workspaceApp: toWorkspaceAppResponse(duplicatedApp) }
  ctx.status = 201
}

export async function duplicate(
  ctx: Ctx<void, InsertWorkspaceAppResponse, { id: string }>
) {
  await sdk.projects.doWithProjectAssignmentsLock(() => duplicateUnlocked(ctx))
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
  const { workspaceApp, projectAssignment } =
    await sdk.projects.doWithProjectAssignmentsLock(() =>
      sdk.workspaceApps.createWithDefaults(ctx.request.body)
    )
  ctx.status = 201
  ctx.body = {
    projectAssignment,
    workspaceApp: toWorkspaceAppResponse(workspaceApp),
  }
}

async function editUnlocked(
  ctx: Ctx<UpdateWorkspaceAppRequest, UpdateWorkspaceAppResponse>
) {
  const { body } = ctx.request

  assertDocumentIdType(body._id, DocumentType.WORKSPACE_APP)

  if (ctx.params.id !== body._id) {
    ctx.throw(400, "Path and body ids do not match")
  }

  const existingWorkspaceApp = await sdk.workspaceApps.get(body._id)
  if (!existingWorkspaceApp) {
    ctx.throw(404)
  }

  const updatedProjectIds = await sdk.projects.resolveUpdatedProjectIds({
    projectIds: body.projectIds,
    currentProjectIds: existingWorkspaceApp.projectIds,
  })

  const workspaceApp = await sdk.workspaceApps.update({
    _id: body._id,
    _rev: body._rev,
    name: body.name,
    url: body.url,
    navigation: body.navigation,
    disabled: body.disabled,
    projectIds: updatedProjectIds,
    // Only overwrite optional theme fields when the client explicitly sent them.
    ...(Object.hasOwn(body, "theme") ? { theme: body.theme } : {}),
    ...(Object.hasOwn(body, "customTheme")
      ? { customTheme: body.customTheme }
      : {}),
  })
  const projectAssignment = await projectAssignmentResult(
    sdk.projects.propagateProjectDependencyChanges({
      rootResourceId: workspaceApp._id!,
      currentProjectIds: workspaceApp.projectIds,
      previousProjectIds: existingWorkspaceApp.projectIds,
      previousResource: existingWorkspaceApp,
      savedResource: workspaceApp,
    })
  )
  ctx.body = {
    projectAssignment,
    workspaceApp: toWorkspaceAppResponse(workspaceApp),
  }
}

export async function edit(
  ctx: Ctx<UpdateWorkspaceAppRequest, UpdateWorkspaceAppResponse>
) {
  await sdk.projects.doWithProjectAssignmentsLock(() => editUnlocked(ctx))
}

export async function remove(ctx: Ctx<void, void>) {
  const { id, rev } = ctx.params

  assertDocumentIdType(id, DocumentType.WORKSPACE_APP)

  await sdk.workspaceApps.remove(id, rev)
  ctx.status = 204
}
