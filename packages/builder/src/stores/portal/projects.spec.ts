import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  ResourceType,
  type FetchProjectsResponse,
  type ImportProjectResponse,
  type ImportProjectTemplateResponse,
  type ProjectResponse,
  type UpdateProjectResponse,
} from "@budibase/types"
import { API } from "@/api"
import { ProjectsStore } from "./projects"
import { get } from "svelte/store"

vi.mock("@/api", () => {
  return {
    API: {
      projects: {
        fetch: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
        delete: vi.fn(),
        exportBundle: vi.fn(),
        importBundle: vi.fn(),
        fetchTemplates: vi.fn(),
        importTemplate: vi.fn(),
      },
    },
  }
})

vi.mock("@budibase/frontend-core", () => {
  return {
    downloadStream: vi.fn(),
  }
})

const fetchProjects = vi.mocked(API.projects.fetch)
const createProject = vi.mocked(API.projects.create)
const updateProject = vi.mocked(API.projects.update)
const deleteProject = vi.mocked(API.projects.delete)
const importBundle = vi.mocked(API.projects.importBundle)
const importTemplate = vi.mocked(API.projects.importTemplate)

const project = (
  id: string,
  overrides: Partial<ProjectResponse> = {}
): ProjectResponse => ({
  _id: id,
  _rev: "1-rev",
  name: id,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  ...overrides,
})

const getProjects = (store: ProjectsStore) => get(store.store)

describe("ProjectsStore", () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  it("does not let an older fetch complete over a newer in-flight fetch", async () => {
    const store = new ProjectsStore()
    const older = Promise.withResolvers<FetchProjectsResponse>()
    const newer = Promise.withResolvers<FetchProjectsResponse>()

    fetchProjects
      .mockReturnValueOnce(older.promise)
      .mockReturnValueOnce(newer.promise)

    const olderFetch = store.fetch()
    const newerFetch = store.fetch()

    older.resolve({ projects: [project("stale_project")] })
    await olderFetch

    const ensuredFetch = store.ensureFetched()

    const alpha = project("project_alpha", { name: "Alpha" })
    const zulu = project("project_zulu", { name: "Zulu" })
    newer.resolve({ projects: [zulu, alpha] })
    await newerFetch

    await expect(ensuredFetch).resolves.toEqual([alpha, zulu])
    expect(getProjects(store)).toEqual([alpha, zulu])
  })

  it("does not expose projects from the previous workspace", async () => {
    const store = new ProjectsStore()
    const firstWorkspace = Promise.withResolvers<FetchProjectsResponse>()
    const secondWorkspace = Promise.withResolvers<FetchProjectsResponse>()

    fetchProjects
      .mockReturnValueOnce(firstWorkspace.promise)
      .mockReturnValueOnce(secondWorkspace.promise)

    const firstFetch = store.fetch("app_workspace_1")
    const secondFetch = store.ensureFetched("app_workspace_2")

    firstWorkspace.resolve({ projects: [project("first_project")] })
    await firstFetch
    expect(store.hasFetched("app_workspace_2")).toBe(false)
    expect(getProjects(store)).toEqual([])

    secondWorkspace.resolve({ projects: [project("second_project")] })
    await secondFetch
    expect(store.hasFetched("app_workspace_1")).toBe(false)
    expect(store.hasFetched("app_workspace_2")).toBe(true)
    expect(getProjects(store)).toEqual([project("second_project")])
  })

  it("returns import setup details and adds the project to the current workspace", async () => {
    const store = new ProjectsStore()
    const existing = project("project_2")
    fetchProjects.mockResolvedValueOnce({ projects: [existing] })
    await store.fetch()
    const response: ImportProjectResponse = {
      project: project("project_1"),
      resources: {
        [ResourceType.PROJECT]: ["project_1"],
        [ResourceType.DATASOURCE]: ["datasource_1"],
      },
      unsupportedContent: [],
      requirements: [
        {
          type: "datasource_secrets",
          resourceId: "datasource_1",
          name: "Customer database",
          reason: "Reconnect the database.",
        },
      ],
    }
    const file = new File(["project"], "project.tar.gz")
    importBundle.mockResolvedValue(response)

    await expect(store.importProject(file)).resolves.toEqual(response)
    expect(getProjects(store)).toEqual([response.project, existing])
  })

  const startConcurrentFetchAndImport = async () => {
    const store = new ProjectsStore()
    const existing = project("project_2")
    fetchProjects.mockResolvedValueOnce({ projects: [existing] })
    await store.fetch()

    const pendingFetch = Promise.withResolvers<FetchProjectsResponse>()
    const pendingImport = Promise.withResolvers<ImportProjectResponse>()
    const importResponse: ImportProjectResponse = {
      project: project("project_1", { _rev: "2-rev" }),
      resources: {},
      requirements: [],
      unsupportedContent: [],
    }
    fetchProjects.mockReturnValueOnce(pendingFetch.promise)
    importBundle.mockReturnValueOnce(pendingImport.promise)
    const fetchPromise = store.fetch()
    const importPromise = store.importProject(
      new File(["project"], "project.tar.gz")
    )
    return {
      store,
      existing,
      pendingFetch,
      pendingImport,
      importResponse,
      fetchPromise,
      importPromise,
    }
  }

  it("keeps one imported project when the fetch finishes before the import", async () => {
    const {
      store,
      existing,
      pendingFetch,
      pendingImport,
      importResponse,
      fetchPromise,
      importPromise,
    } = await startConcurrentFetchAndImport()

    pendingFetch.resolve({ projects: [existing, project("project_1")] })
    await fetchPromise
    pendingImport.resolve(importResponse)
    await importPromise

    expect(getProjects(store)).toEqual([importResponse.project, existing])
  })

  it("keeps the imported project when an older fetch finishes after the import", async () => {
    const {
      store,
      existing,
      pendingFetch,
      pendingImport,
      importResponse,
      fetchPromise,
      importPromise,
    } = await startConcurrentFetchAndImport()

    pendingImport.resolve(importResponse)
    await importPromise
    pendingFetch.resolve({ projects: [existing] })
    await fetchPromise

    expect(getProjects(store)).toEqual([importResponse.project, existing])
  })

  const templateResponse = (): ImportProjectTemplateResponse => ({
    project: project("project_imported"),
    resources: { [ResourceType.PROJECT]: ["project_imported"] },
    unsupportedContent: [],
    requirements: [],
    template: {
      key: "project/operations",
      version: "1.0.0",
      packageVersion: 2,
      catalogueVersion: "2026-10-07.1",
    },
  })

  it.each(["create", "import", "template"])(
    "keeps the initial project list when a project is added by %s",
    async action => {
      const store = new ProjectsStore()
      const initialFetch = Promise.withResolvers<FetchProjectsResponse>()
      const existing = project("project_existing")
      const added = project("project_imported", { _rev: "2-rev" })
      const response = { ...templateResponse(), project: added }
      fetchProjects.mockReturnValueOnce(initialFetch.promise)
      createProject.mockResolvedValue({ project: added })
      importBundle.mockResolvedValue(response)
      importTemplate.mockResolvedValue(response)
      const fetching = store.fetch("app_dev_current")

      if (action === "create") {
        await store.create({ name: added.name })
      } else if (action === "import") {
        await store.importProject(new File(["project"], "project.tar.gz"))
      } else {
        await store.importTemplate({
          templateKey: "project/operations",
          workspaceId: "app_dev_current",
        })
      }
      initialFetch.resolve({
        projects: [existing, { ...added, _rev: "1-rev" }],
      })
      await fetching

      expect(getProjects(store)).toEqual([existing, added])
      expect(store.hasFetched()).toBe(true)
    }
  )

  it("imports into the selected destination without changing current projects", async () => {
    const store = new ProjectsStore()
    const current = project("project_current")
    const response = templateResponse()
    importTemplate.mockResolvedValue(response)
    fetchProjects.mockResolvedValue({ projects: [current] })
    await store.fetch("app_dev_current")

    await expect(
      store.importTemplate({
        templateKey: "project/operations",
        workspaceId: "app_dev_destination",
      })
    ).resolves.toEqual(response)

    expect(importTemplate).toHaveBeenCalledWith({
      templateKey: "project/operations",
      workspaceId: "app_dev_destination",
    })
    expect(getProjects(store)).toEqual([current])
  })

  it("keeps a template import when an older fetch finishes afterwards", async () => {
    const store = new ProjectsStore()
    const current = project("project_current")
    const response = templateResponse()
    const staleFetch = Promise.withResolvers<FetchProjectsResponse>()
    fetchProjects
      .mockResolvedValueOnce({ projects: [current] })
      .mockReturnValueOnce(staleFetch.promise)
    importTemplate.mockResolvedValue(response)
    await store.fetch("app_dev_current")
    const fetching = store.fetch("app_dev_current")

    await store.importTemplate({
      templateKey: "project/operations",
      workspaceId: "app_dev_current",
    })
    staleFetch.resolve({ projects: [current] })
    await fetching

    expect(getProjects(store)).toEqual([current, response.project])
  })

  it("does not let a late template import discard the next workspace's fetch", async () => {
    const store = new ProjectsStore()
    const importing = Promise.withResolvers<ImportProjectTemplateResponse>()
    const nextFetch = Promise.withResolvers<FetchProjectsResponse>()
    const nextProject = project("next_workspace_project")
    fetchProjects
      .mockResolvedValueOnce({ projects: [] })
      .mockReturnValueOnce(nextFetch.promise)
    importTemplate.mockReturnValueOnce(importing.promise)
    await store.fetch("app_dev_current")
    const importPromise = store.importTemplate({
      templateKey: "project/operations",
      workspaceId: "app_dev_current",
    })
    const fetching = store.fetch("app_dev_next")

    importing.resolve(templateResponse())
    await importPromise
    nextFetch.resolve({ projects: [nextProject] })
    await fetching

    expect(getProjects(store)).toEqual([nextProject])
  })

  it("does not let an in-flight fetch overwrite a created project", async () => {
    const store = new ProjectsStore()
    const fetch = Promise.withResolvers<FetchProjectsResponse>()
    const alpha = project("project_alpha", { name: "Alpha" })
    const zulu = project("project_zulu", { name: "Zulu" })
    const created = project("project_bravo", { name: "Bravo" })
    fetchProjects.mockResolvedValueOnce({ projects: [alpha, zulu] })
    await store.fetch()
    fetchProjects.mockReturnValue(fetch.promise)
    createProject.mockResolvedValue({ project: created })

    const fetchPromise = store.fetch()
    await store.create({ name: created.name })
    fetch.resolve({ projects: [alpha, zulu] })
    await fetchPromise

    expect(getProjects(store)).toEqual([alpha, created, zulu])
  })

  it("does not let an in-flight fetch overwrite an updated project", async () => {
    const store = new ProjectsStore()
    const fetch = Promise.withResolvers<FetchProjectsResponse>()
    const alpha = project("project_alpha", { name: "Alpha" })
    const original = project("project_charlie", { name: "Charlie" })
    const updated: ProjectResponse = {
      ...original,
      _rev: "2-rev",
      name: "Aardvark",
    }
    const response: UpdateProjectResponse = { project: updated }

    fetchProjects.mockResolvedValueOnce({ projects: [alpha, original] })
    await store.fetch()
    fetchProjects.mockReturnValue(fetch.promise)
    updateProject.mockResolvedValue(response)

    const fetchPromise = store.fetch()
    await store.updateProject({
      _id: original._id,
      _rev: original._rev,
      name: updated.name,
    })
    fetch.resolve({ projects: [alpha, original] })

    await fetchPromise
    expect(getProjects(store)).toEqual([updated, alpha])
  })

  it("does not let an in-flight fetch re-add a deleted project", async () => {
    const store = new ProjectsStore()
    const fetch = Promise.withResolvers<FetchProjectsResponse>()
    const deleted = project("project_1")
    const retained = project("project_2")

    fetchProjects.mockResolvedValueOnce({ projects: [deleted, retained] })
    await store.fetch()
    fetchProjects.mockReturnValue(fetch.promise)
    deleteProject.mockResolvedValue(undefined)

    const fetchPromise = store.fetch()
    await store.deleteProject(deleted._id, deleted._rev)
    fetch.resolve({ projects: [deleted, retained] })

    await fetchPromise
    expect(getProjects(store)).toEqual([retained])
  })

  const createStoreWithPendingWorkspaceFetch = async () => {
    const store = new ProjectsStore()
    const pendingFetch = Promise.withResolvers<FetchProjectsResponse>()
    const original = project("project_1")
    const secondWorkspaceProject = project("workspace_2_project")
    fetchProjects
      .mockResolvedValueOnce({ projects: [original] })
      .mockReturnValueOnce(pendingFetch.promise)
    await store.fetch("app_workspace_1")
    return { store, pendingFetch, original, secondWorkspaceProject }
  }

  it("does not let a late update discard the next workspace's fetch", async () => {
    const { store, pendingFetch, original, secondWorkspaceProject } =
      await createStoreWithPendingWorkspaceFetch()
    const pendingUpdate = Promise.withResolvers<UpdateProjectResponse>()
    updateProject.mockReturnValueOnce(pendingUpdate.promise)

    const updatePromise = store.updateProject(original)
    const workspaceFetch = store.fetch("app_workspace_2")
    pendingUpdate.resolve({ project: original })
    await updatePromise
    pendingFetch.resolve({ projects: [secondWorkspaceProject] })
    await workspaceFetch

    expect(getProjects(store)).toEqual([secondWorkspaceProject])
  })

  it("does not let a late delete discard the next workspace's fetch", async () => {
    const { store, pendingFetch, original, secondWorkspaceProject } =
      await createStoreWithPendingWorkspaceFetch()
    const pendingDelete = Promise.withResolvers<void>()
    deleteProject.mockReturnValueOnce(pendingDelete.promise)

    const deletePromise = store.deleteProject(original._id, original._rev)
    const workspaceFetch = store.fetch("app_workspace_2")
    pendingDelete.resolve()
    await deletePromise
    pendingFetch.resolve({ projects: [secondWorkspaceProject] })
    await workspaceFetch

    expect(getProjects(store)).toEqual([secondWorkspaceProject])
  })
})
