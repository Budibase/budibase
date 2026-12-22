import { env as coreEnv, HTTPError } from "@budibase/backend-core"
import {
  MAX_PROJECT_TEMPLATE_KEY_LENGTH,
  MAX_PROJECT_TEMPLATE_SLUG_LENGTH,
  PROJECT_TEMPLATE_KEY_PATTERN,
} from "@budibase/shared-core"
import type {
  FetchProjectTemplatesResponse,
  ProjectTemplateMetadata,
} from "@budibase/types"
import { createHash } from "crypto"
import nodeFetch, { type Response } from "node-fetch"
import semver from "semver"
import { Transform, type TransformCallback, Writable } from "stream"
import { pipeline } from "stream/promises"
import { z } from "zod"
import env from "../../../environment"
import {
  MAX_PROJECT_ARCHIVE_SIZE_BYTES,
  PROJECT_EXPORT_FORMAT_VERSION,
} from "./backups/constants"

const PROJECT_CATALOGUE_SCHEMA_VERSION = 1
const PROJECT_CATALOGUE_POINTER_PATH = "catalogue/project/v1/current.json"
const MAX_POINTER_SIZE_BYTES = 4096
const MAX_CATALOGUE_SIZE_BYTES = 1024 * 1024
const FETCH_TIMEOUT_MS = 15000

const invalidPointer = () =>
  new HTTPError("Project template catalogue pointer is invalid.", 502)

const invalidCatalogue = () =>
  new HTTPError("Project template catalogue is invalid.", 502)

const text = (maxLength: number) => z.string().max(maxLength).trim().min(1)
const templateKey = text(MAX_PROJECT_TEMPLATE_KEY_LENGTH).regex(
  PROJECT_TEMPLATE_KEY_PATTERN
)
const sha256 = z.string().regex(/^[a-f0-9]{64}$/)
const catalogueVersion = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/)
const schemaVersion = z.literal(PROJECT_CATALOGUE_SCHEMA_VERSION)

const pointerSchema = z.object({ schemaVersion, catalogueVersion, sha256 })

const compatibilitySchema = z
  .object({
    minBudibaseVersion: text(64),
    maxBudibaseVersionExclusive: text(64).optional(),
    requiredFeatures: z
      .array(z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/))
      .refine(features => new Set(features).size === features.length),
  })
  .refine(
    ({ minBudibaseVersion: min, maxBudibaseVersionExclusive: max }) =>
      semver.valid(min) && (!max || (semver.valid(max) && semver.lt(min, max)))
  )

const imageUrl = text(2048).refine(value => {
  const url = URL.parse(value)
  return url?.protocol === "https:" && !url.username && !url.password
})

const templateSchema = z
  .object({
    key: templateKey,
    slug: text(MAX_PROJECT_TEMPLATE_SLUG_LENGTH),
    version: text(64).regex(/^[0-9]+\.[0-9]+\.[0-9]+$/),
    name: text(100),
    description: text(500),
    category: text(80),
    image: imageUrl.optional(),
    icon: text(80).optional(),
    background: text(7)
      .regex(/^#[a-fA-F0-9]{6}$/)
      .optional(),
    owner: text(100),
    status: text(20).pipe(z.enum(["active", "deprecated", "withdrawn"])),
    compatibility: compatibilitySchema,
    deprecation: z
      .object({
        message: text(500),
        replacementKey: templateKey.optional(),
      })
      .optional(),
    artifact: z.object({
      packageVersion: z.int().positive(),
      sizeBytes: z.int().positive().max(MAX_PROJECT_ARCHIVE_SIZE_BYTES),
      sha256,
    }),
  })
  .refine(({ key, slug }) => key === `project/${slug}`)
  .refine(
    ({ status, deprecation }) => (status === "deprecated") === !!deprecation
  )

const catalogueSchema = z.object({
  schemaVersion,
  catalogueVersion,
  publishedAt: z.string().refine(value => !Number.isNaN(Date.parse(value))),
  templates: z
    .array(templateSchema)
    .refine(
      templates =>
        new Set(templates.map(template => template.key)).size ===
        templates.length
    ),
})

type ProjectTemplateCatalogueEntry = z.infer<typeof templateSchema>

export interface ResolvedProjectTemplate {
  template: ProjectTemplateMetadata
  slug: string
  artifact: ProjectTemplateCatalogueEntry["artifact"]
}

const isCompatible = (template: ProjectTemplateCatalogueEntry) => {
  const currentVersion = semver.valid(coreEnv.VERSION)
  if (!currentVersion) {
    throw new HTTPError(
      "Project template compatibility cannot be evaluated.",
      500
    )
  }

  return (
    template.artifact.packageVersion === PROJECT_EXPORT_FORMAT_VERSION &&
    template.compatibility.requiredFeatures.length === 0 &&
    semver.gte(currentVersion, template.compatibility.minBudibaseVersion) &&
    (!template.compatibility.maxBudibaseVersionExclusive ||
      semver.lt(
        currentVersion,
        template.compatibility.maxBudibaseVersionExclusive
      ))
  )
}

const resolveEntry = ({
  template: { slug, artifact, ...metadata },
  catalogueVersion,
}: {
  template: ProjectTemplateCatalogueEntry
  catalogueVersion: string
}): ResolvedProjectTemplate => ({
  template: {
    ...metadata,
    packageVersion: artifact.packageVersion,
    catalogueVersion,
  },
  slug,
  artifact,
})

class SizeLimitTransform extends Transform {
  bytes = 0

  constructor(private readonly maxBytes: number) {
    super()
  }

  _transform(chunk: Buffer, _encoding: string, callback: TransformCallback) {
    this.bytes += chunk.length
    if (this.bytes > this.maxBytes) {
      callback(new HTTPError("Project template response is too large.", 502))
      return
    }
    callback(null, chunk)
  }
}

export const readProjectTemplateRepositoryPath = async <T>({
  path,
  read,
  timeoutMs = FETCH_TIMEOUT_MS,
}: {
  path: string
  read: (response: Response) => Promise<T>
  timeoutMs?: number
}): Promise<T> => {
  let repositoryUrl: URL
  try {
    repositoryUrl = new URL(env.PROJECT_TEMPLATE_REPOSITORY_URL)
  } catch {
    throw new HTTPError("Project template repository is invalid.", 500)
  }

  const insecureLoopback =
    coreEnv.isDev() &&
    repositoryUrl.protocol === "http:" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(repositoryUrl.hostname)
  if (
    (repositoryUrl.protocol !== "https:" && !insecureLoopback) ||
    repositoryUrl.username ||
    repositoryUrl.password
  ) {
    throw new HTTPError("Project template repository is invalid.", 500)
  }

  const url = new URL(path, `${repositoryUrl.toString().replace(/\/$/, "")}/`)
  const abortController = new AbortController()
  const timeout = setTimeout(() => abortController.abort(), timeoutMs)
  timeout.unref()
  try {
    const response = await nodeFetch(url, {
      timeout: timeoutMs,
      redirect: "error",
      signal: abortController.signal,
    })
    if (!response.ok || !response.body) {
      throw new HTTPError("Project template repository is unavailable.", 502)
    }
    return await read(response)
  } catch (err) {
    abortController.abort()
    if (err instanceof HTTPError) {
      throw err
    }
    throw new HTTPError("Project template repository is unavailable.", 502)
  } finally {
    clearTimeout(timeout)
  }
}

const readResponse = async ({
  response,
  maxBytes,
}: {
  response: Response
  maxBytes: number
}) => {
  const chunks: Uint8Array[] = []
  const collector = new Writable({
    write(chunk: Uint8Array, _encoding, callback) {
      chunks.push(chunk)
      callback()
    },
  })
  await pipeline(response.body, new SizeLimitTransform(maxBytes), collector)
  return Buffer.concat(chunks)
}

const parseJson = ({
  buffer,
  invalid,
}: {
  buffer: Buffer
  invalid: () => HTTPError
}) => {
  try {
    return JSON.parse(buffer.toString("utf8")) as unknown
  } catch {
    throw invalid()
  }
}

const fetchCatalogue = async () => {
  const pointerBuffer = await readProjectTemplateRepositoryPath({
    path: PROJECT_CATALOGUE_POINTER_PATH,
    read: response =>
      readResponse({ response, maxBytes: MAX_POINTER_SIZE_BYTES }),
  })
  const pointer = pointerSchema.safeParse(
    parseJson({ buffer: pointerBuffer, invalid: invalidPointer })
  )
  if (!pointer.success) {
    throw invalidPointer()
  }
  const { catalogueVersion, sha256: catalogueSha256 } = pointer.data

  const catalogueBuffer = await readProjectTemplateRepositoryPath({
    path: `catalogue/project/v1/releases/${catalogueVersion}.json`,
    read: response =>
      readResponse({ response, maxBytes: MAX_CATALOGUE_SIZE_BYTES }),
  })
  const { buffer, byteOffset, byteLength } = catalogueBuffer
  const actualSha256 = createHash("sha256")
    .update(new Uint8Array(buffer, byteOffset, byteLength))
    .digest("hex")
  if (actualSha256 !== catalogueSha256) {
    throw new HTTPError(
      "Project template catalogue checksum does not match.",
      502
    )
  }

  const catalogue = catalogueSchema.safeParse(
    parseJson({ buffer: catalogueBuffer, invalid: invalidCatalogue })
  )
  if (
    !catalogue.success ||
    catalogue.data.catalogueVersion !== catalogueVersion
  ) {
    throw invalidCatalogue()
  }
  return catalogue.data
}

export const fetchProjectTemplates =
  async (): Promise<FetchProjectTemplatesResponse> => {
    const { catalogueVersion, templates } = await fetchCatalogue()
    return {
      catalogueVersion,
      templates: templates
        .filter(template => template.status !== "withdrawn")
        .filter(isCompatible)
        .map(template => resolveEntry({ template, catalogueVersion }).template)
        .sort(
          (a, b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key)
        ),
    }
  }

export const resolveProjectTemplate = async (
  templateKey: string
): Promise<ResolvedProjectTemplate> => {
  if (
    templateKey.length > MAX_PROJECT_TEMPLATE_KEY_LENGTH ||
    !PROJECT_TEMPLATE_KEY_PATTERN.test(templateKey)
  ) {
    throw new HTTPError("Project template key is invalid.", 400)
  }

  const catalogue = await fetchCatalogue()
  const template = catalogue.templates.find(entry => entry.key === templateKey)
  if (!template || template.status === "withdrawn") {
    throw new HTTPError(`Project template '${templateKey}' not found.`, 404)
  }
  if (!isCompatible(template)) {
    throw new HTTPError(
      `Project template '${templateKey}' is not compatible with this Budibase version.`,
      409
    )
  }

  return resolveEntry({
    template,
    catalogueVersion: catalogue.catalogueVersion,
  })
}
