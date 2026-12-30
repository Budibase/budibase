import {
  CreateProjectRequest,
  CreateProjectResponse,
  Ctx,
  ExportProjectRequest,
  ExportProjectResponse,
  FetchProjectsResponse,
  ImportProjectRequest,
  ImportProjectResponse,
  KoaFile,
  ProjectDependenciesResponse,
  Project,
  ProjectResponse,
  UpdateProjectAssignmentRequest,
  UpdateProjectAssignmentResponse,
  UpdateProjectRequest,
  UpdateProjectResponse,
} from "@budibase/types"
import fsp from "fs/promises"
import type { Next } from "koa"
import sdk from "../../sdk"
import { refreshProjectImportSetup } from "../../sdk/workspace/projects/importSetup"

export const toProjectResponse = (project: Project): ProjectResponse => {
  return {
    _id: project._id!,
    _rev: project._rev!,
    name: project.name,
    description: project.description,
    readme: project.readme,
    color: project.color,
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
    importSetup: project.importSetup,
  }
}

export async function fetch(ctx: Ctx<void, FetchProjectsResponse>) {
  const projects = await refreshProjectImportSetup({
    projects: await sdk.projects.fetch(),
  })
  ctx.body = {
    projects: projects.map(toProjectResponse),
  }
}

export async function create(
  ctx: Ctx<CreateProjectRequest, CreateProjectResponse>
) {
  const { body } = ctx.request
  const project = {
    name: body.name,
    description: body.description,
    readme: body.readme,
    color: body.color,
  }

  const created = await sdk.projects.create(project)
  ctx.status = 201
  ctx.body = {
    project: toProjectResponse(created),
  }
}

export async function update(
  ctx: Ctx<UpdateProjectRequest, UpdateProjectResponse>
) {
  const { body } = ctx.request

  if (ctx.params.id !== body._id) {
    ctx.throw(400, "Path and body ids do not match")
  }

  const project = {
    _id: body._id,
    _rev: body._rev,
    name: body.name,
    description: body.description,
    ...(body.readme !== undefined ? { readme: body.readme } : {}),
    color: body.color,
  }
  const updated = await sdk.projects.update(project)
  const [refreshed] = await refreshProjectImportSetup({ projects: [updated] })
  ctx.body = {
    project: toProjectResponse(refreshed),
  }
}

export async function dependencies(
  ctx: Ctx<void, ProjectDependenciesResponse>
) {
  ctx.body = {
    dependencies: await sdk.projects.getProjectDependencies(ctx.params.id),
  }
}

export async function updateAssignment(
  ctx: Ctx<UpdateProjectAssignmentRequest, UpdateProjectAssignmentResponse>
) {
  ctx.body = await sdk.projects.updateAssignment({
    ...ctx.request.body,
    resourceId: ctx.params.resourceId,
  })
}

export async function remove(ctx: Ctx<void, void>) {
  const { id, rev } = ctx.params
  await sdk.projects.remove(id, rev)
  ctx.status = 204
}

export async function exportBundle(
  ctx: Ctx<ExportProjectRequest, ExportProjectResponse>
) {
  const { id } = ctx.params
  const project = await sdk.projects.get(id)
  if (!project) {
    ctx.throw(404, `Project with id '${id}' not found.`)
  }

  const encryptPassword = ctx.request.body?.encryptPassword || undefined

  // Project exports are streamed and can exceed the default request timeout.
  ctx.req.setTimeout(0)

  const extension = encryptPassword ? "enc.tar.gz" : "tar.gz"
  const identifier = `${project.name}-project-export-${Date.now()}.${extension}`
  const exportStream = await sdk.projects.streamExportProject({
    projectId: id,
    encryptPassword,
    includeRows: ctx.request.body?.includeRows,
    dependencyIds: ctx.request.body?.dependencyIds,
  })
  ctx.attachment(identifier)
  ctx.body = exportStream
}

interface ProjectImportFiles {
  [field: string]: KoaFile | KoaFile[]
}

export async function cleanupImportFiles(ctx: Ctx, next: Next) {
  try {
    await next()
  } finally {
    const files = ctx.request.files as ProjectImportFiles | undefined
    await Promise.all(
      Object.values(files || {})
        .flat()
        .map(async file => {
          if (file.filepath) {
            await fsp.rm(file.filepath, { force: true }).catch(error => {
              console.log(
                "Failed to remove uploaded Project import archive",
                error
              )
            })
          }
        })
    )
  }
}

export async function importBundle(
  ctx: Ctx<ImportProjectRequest, ImportProjectResponse>
) {
  const files = ctx.request.files as ProjectImportFiles | undefined
  const file = files?.file

  if (!file) {
    ctx.throw(400, "Must supply Project export file to import")
  }
  if (Array.isArray(file)) {
    ctx.throw(400, "Must only supply one Project export")
  }
  const filePath = file.filepath
  if (!filePath) {
    ctx.throw(400, "Must supply Project export file to import")
  }

  ctx.body = await sdk.projects.importProject(
    {
      path: filePath,
    },
    {
      encryptPassword: ctx.request.body?.encryptPassword || undefined,
    }
  )
}
