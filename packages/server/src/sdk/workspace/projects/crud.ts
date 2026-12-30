import { context, docIds, HTTPError } from "@budibase/backend-core"
import { helpers } from "@budibase/shared-core"
import {
  type AnyDocument,
  DocumentType,
  MAX_PROJECT_NAME_LENGTH,
  MAX_PROJECT_README_LENGTH,
  prefixed,
  type Project,
} from "@budibase/types"
import { fetchAssignedProjectDocs, hasProject, removeProjectId } from "./utils"

interface CreateProjectInput {
  name: string
  description?: string
  readme?: string
  color?: string
}

interface UpdateProjectInput {
  _id: string
  _rev: string
  name?: string
  description?: string
  readme?: string
  color?: string
}

type Rollback = () => Promise<void>

const normaliseProjectColor = (color?: string) => {
  try {
    return helpers.normaliseSafeCssColor(color)
  } catch {
    throw new HTTPError("Project color is invalid.", 400)
  }
}

const validateProjectName = (name?: string) => {
  if (typeof name !== "string" || !name.trim()) {
    throw new HTTPError("Project name is required.", 400)
  }
  if (name.length > MAX_PROJECT_NAME_LENGTH) {
    throw new HTTPError(
      `Project name must be at most ${MAX_PROJECT_NAME_LENGTH} characters.`,
      400
    )
  }
}

const validateProjectReadme = (readme: unknown) => {
  if (
    readme !== undefined &&
    (typeof readme !== "string" || readme.length > MAX_PROJECT_README_LENGTH)
  ) {
    throw new HTTPError(
      `Project README must be a string of at most ${MAX_PROJECT_README_LENGTH} characters.`,
      400
    )
  }
}

const isProjectId = (id?: string) =>
  id?.startsWith(prefixed(DocumentType.PROJECT))

export async function fetch(): Promise<Project[]> {
  const db = context.getWorkspaceDB()
  const docs = await db.allDocs<Project>(
    docIds.getProjectParams(null, { include_docs: true })
  )

  return docs.rows
    .map(row => row.doc)
    .filter((doc): doc is Project => !!doc)
    .sort((a, b) => a.name.localeCompare(b.name))
}

export async function get(id: string): Promise<Project | undefined> {
  if (!isProjectId(id)) {
    return undefined
  }

  const db = context.getWorkspaceDB()
  const project = await db.tryGet<Project>(id)
  return isProjectId(project?._id) ? project : undefined
}

export async function create(project: CreateProjectInput): Promise<Project> {
  validateProjectName(project.name)
  validateProjectReadme(project.readme)

  const db = context.getWorkspaceDB()
  const now = new Date().toISOString()

  const response = await db.put(
    {
      ...project,
      color: normaliseProjectColor(project.color),
      _id: docIds.generateProjectID(),
      createdAt: now,
      updatedAt: now,
    },
    { returnDoc: true }
  )

  return response.doc
}

export async function update(project: UpdateProjectInput): Promise<Project> {
  if (!project._id) {
    throw new HTTPError("Project id is required.", 400)
  }
  if (!project._rev) {
    throw new HTTPError("Project revision is required.", 400)
  }
  if (Object.hasOwn(project, "name")) {
    validateProjectName(project.name)
  }
  validateProjectReadme(project.readme)

  const db = context.getWorkspaceDB()
  const persisted = await get(project._id)
  if (!persisted) {
    throw new HTTPError(`Project with id '${project._id}' not found.`, 404)
  }

  const response = await db.put(
    {
      ...persisted,
      ...project,
      readme: project.readme ?? persisted.readme,
      ...(Object.hasOwn(project, "color")
        ? { color: normaliseProjectColor(project.color) }
        : {}),
      _rev: project._rev,
      createdAt: persisted.createdAt,
      updatedAt: new Date().toISOString(),
    },
    { returnDoc: true }
  )

  return response.doc
}

const rollbackAssignments = async (rollbacks: Rollback[]) => {
  const results = await Promise.allSettled(
    rollbacks.reverse().map(rollback => rollback())
  )
  const failures = results.filter(result => result.status === "rejected")
  if (failures.length) {
    console.log("Failed to roll back project assignment cleanup", { failures })
  }
}

async function clearAssignments({
  projectId,
  rollbacks,
}: {
  projectId: string
  rollbacks?: Rollback[]
}) {
  const db = context.getWorkspaceDB()
  const assignedDocs = await fetchAssignedProjectDocs(projectId)
  let originals = assignedDocs.filter(
    doc => doc._id && hasProject(doc, projectId)
  )

  for (let attempt = 0; originals.length; attempt++) {
    const results = await db.bulkDocs(
      originals.map(doc => removeProjectId(doc, projectId))
    )
    for (const [index, result] of results.entries()) {
      if (result.error) continue
      const original = originals[index]
      rollbacks?.push(async () => {
        await db.put({ ...original, _rev: result.rev })
      })
    }
    const failures = results.filter(result => result.error)
    if (!failures.length) break
    if (failures.some(result => result.error !== "conflict")) {
      throw new HTTPError("Failed to clear project assignments.", 500)
    }
    if (attempt >= 2) {
      throw new HTTPError("Failed to clear project assignments.", 409)
    }
    const latest = await db.getMultiple<AnyDocument>(
      failures.map(result => result.id),
      { allowMissing: true }
    )
    originals = latest.filter(doc => hasProject(doc, projectId))
  }
}

export async function remove(id: string, rev: string) {
  const db = context.getWorkspaceDB()
  const project = await get(id)
  if (!project) {
    throw new HTTPError(`Project with id '${id}' not found.`, 404)
  }
  if (project._rev !== rev) {
    throw new HTTPError("Project revision does not match.", 409)
  }

  const rollbacks: Rollback[] = []
  let result
  try {
    await clearAssignments({ projectId: id, rollbacks })
    result = await db.remove(id, rev)
  } catch (err) {
    await rollbackAssignments(rollbacks)
    throw err
  }

  // Catch assignments made during deletion. The delete has already committed.
  try {
    await clearAssignments({ projectId: id })
  } catch (error) {
    console.log("Failed to clear late project assignments", {
      projectId: id,
      error,
    })
  }
  return result
}
