import { API } from "@/api"
import { downloadStream } from "@budibase/frontend-core"
import type {
  CreateProjectRequest,
  ExportProjectRequest,
  ImportProjectRequest,
  ImportProjectResponse,
  ImportProjectTemplateRequest,
  ImportProjectTemplateResponse,
  PreviewProjectAssignmentRequest,
  ProjectTemplateMetadata,
  ProjectResponse,
  UpdateProjectAssignmentRequest,
  UpdateProjectRequest,
} from "@budibase/types"
import { BudiStore } from "../BudiStore"
import { get } from "svelte/store"

const sortProjectsByName = (projects: ProjectResponse[]) =>
  [...projects].sort(
    (a, b) => a.name.localeCompare(b.name) || a._id.localeCompare(b._id)
  )

export class ProjectsStore extends BudiStore<ProjectResponse[]> {
  private loaded = false
  private fetchPromise: Promise<ProjectResponse[]> | undefined
  private workspaceId: string | undefined

  constructor() {
    super([])
  }

  private selectWorkspace = (workspaceId?: string) => {
    if (workspaceId === this.workspaceId) {
      return
    }

    this.workspaceId = workspaceId
    this.loaded = false
    this.fetchPromise = undefined
    this.set([])
  }

  fetch = async (workspaceId?: string) => {
    this.selectWorkspace(workspaceId)
    const promise = API.projects
      .fetch()
      .then(({ projects }) => {
        if (this.fetchPromise !== promise || this.workspaceId !== workspaceId) {
          return sortProjectsByName(projects)
        }

        // A project can be created or imported while the first list is loading.
        let current = projects
        if (!this.loaded) {
          const added = get(this.store)
          const addedIds = new Set(added.map(project => project._id))
          current = [
            ...projects.filter(project => !addedIds.has(project._id)),
            ...added,
          ]
        }
        const sortedProjects = sortProjectsByName(current)
        this.loaded = true
        this.set(sortedProjects)
        return sortedProjects
      })
      .finally(() => {
        if (this.fetchPromise === promise) {
          this.fetchPromise = undefined
        }
      })
    this.fetchPromise = promise
    return await promise
  }

  ensureFetched = async (workspaceId?: string) => {
    this.selectWorkspace(workspaceId)
    if (this.fetchPromise) {
      return await this.fetchPromise
    }
    if (this.loaded) {
      return get(this.store)
    }
    return await this.fetch(workspaceId)
  }

  hasFetched = (workspaceId = this.workspaceId) =>
    this.loaded && this.workspaceId === workspaceId

  private invalidateFetch = () => {
    this.fetchPromise = undefined
  }

  create = async (project: CreateProjectRequest) => {
    const workspaceId = this.workspaceId
    const response = await API.projects.create(project)
    this.addProject({ project: response.project, workspaceId })
    return response.project
  }

  exportProject = async ({
    id,
    ...body
  }: ExportProjectRequest & { id: string }) => {
    const response = await API.projects.exportBundle(id, body)
    await downloadStream(response)
  }

  private addProject = ({
    project,
    workspaceId,
  }: {
    project: ProjectResponse
    workspaceId: string | undefined
  }) => {
    if (this.workspaceId !== workspaceId) {
      return
    }
    if (this.loaded) {
      this.invalidateFetch()
    }
    this.update(state =>
      sortProjectsByName([
        ...state.filter(existing => existing._id !== project._id),
        project,
      ])
    )
  }

  importProject = async (
    file: File,
    body?: ImportProjectRequest
  ): Promise<ImportProjectResponse> => {
    const workspaceId = this.workspaceId
    const response = await API.projects.importBundle(file, body)
    this.addProject({ project: response.project, workspaceId })
    return response
  }

  fetchTemplates = async (): Promise<ProjectTemplateMetadata[]> => {
    const response = await API.projects.fetchTemplates()
    return response.templates
  }

  importTemplate = async ({
    templateKey,
    workspaceId,
  }: ImportProjectTemplateRequest & {
    workspaceId: string
  }): Promise<ImportProjectTemplateResponse> => {
    const response = await API.projects.importTemplate({
      templateKey,
      workspaceId,
    })
    this.addProject({ project: response.project, workspaceId })
    return response
  }

  updateProject = async (project: UpdateProjectRequest) => {
    const workspaceId = this.workspaceId
    const response = await API.projects.update(project)
    if (this.workspaceId !== workspaceId) {
      return response.project
    }
    this.invalidateFetch()
    this.update(state =>
      sortProjectsByName(
        state.map(existing =>
          existing._id === response.project._id ? response.project : existing
        )
      )
    )
    return response.project
  }

  previewAssignment = async (request: PreviewProjectAssignmentRequest) =>
    await API.projects.previewAssignment(request)

  updateAssignment = async ({
    resourceId,
    request,
  }: {
    resourceId: string
    request: UpdateProjectAssignmentRequest
  }) => await API.projects.updateAssignment({ resourceId, request })

  deleteProject = async (id: string, rev: string) => {
    const workspaceId = this.workspaceId
    await API.projects.delete(id, rev)
    if (this.workspaceId !== workspaceId) {
      return
    }
    this.invalidateFetch()
    this.update(state => state.filter(project => project._id !== id))
  }
}

export const projectsStore = new ProjectsStore()
