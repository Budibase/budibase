const sanitize = require("sanitize-s3-objectkey")

import {
  _Object,
  GetObjectCommand,
  HeadObjectCommandOutput,
  PutObjectCommandInput,
  S3,
  S3ClientConfig,
  _Object as S3Object,
} from "@aws-sdk/client-s3"
import { Upload } from "@aws-sdk/lib-storage"
import { getSignedUrl } from "@aws-sdk/s3-request-presigner"
import { NodeHttpHandler } from "@smithy/node-http-handler"
import { utils } from "@budibase/shared-core"
import { NodeJsClient } from "@smithy/types"
import { timingSafeEqual } from "crypto"
import tracer from "dd-trace"
import fs, { PathLike, ReadStream } from "fs"
import fsp from "fs/promises"
import https from "https"
import { dirname, join, resolve, sep } from "path"
import stream, { Readable } from "stream"
import { pipeline } from "stream/promises"
import { ReadableStream } from "stream/web"
import { v4 } from "uuid"
import { extractStream } from "../tarExtraction"
import { WORKSPACE_DEV_PREFIX, WORKSPACE_PREFIX } from "../db"
import env from "../environment"
import { fetchWithBlacklist } from "../utils/outboundFetch"
import { bucketTTLConfig, budibaseTempDir } from "./utils"

// use this as a temporary store of buckets that are being created
const STATE = {
  bucketCreationPromises: {},
}
export const SIGNED_FILE_PREFIX = "/files/signed"

type ListParams = {
  ContinuationToken?: string
}

type BaseUploadParams = {
  bucket: string
  filename: string
  type?: string | null
  metadata?: { [key: string]: string | undefined }
  body?: ReadableStream | Buffer
  ttl?: number
  addTTL?: boolean
  extra?: any
}

type UploadParams = BaseUploadParams & {
  path?: string | PathLike
}

export type StreamTypes = ReadStream | NodeJS.ReadableStream

export type StreamUploadParams = BaseUploadParams & {
  stream?: StreamTypes
}

export type StreamUploadManyParams = {
  bucket: string
  files: Array<
    {
      filename: string
      stream: StreamTypes
    } & Pick<BaseUploadParams, "type" | "extra">
  >
  ttl?: number
}

const CONTENT_TYPE_MAP: any = {
  txt: "text/plain",
  html: "text/html",
  css: "text/css",
  js: "application/javascript",
  json: "application/json",
  gz: "application/gzip",
  svg: "image/svg+xml",
  form: "multipart/form-data",
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  csv: "text/csv",
  zip: "application/zip",
}

const STRING_CONTENT_TYPES = [
  CONTENT_TYPE_MAP.html,
  CONTENT_TYPE_MAP.css,
  CONTENT_TYPE_MAP.js,
  CONTENT_TYPE_MAP.json,
]

// does normal sanitization and then swaps dev apps to apps
export function sanitizeKey(input: string): string {
  const key = sanitize(sanitizeBucket(input)).replace(/\\/g, "/")
  if (
    key
      .split("/")
      .some((segment: string) => segment === "." || segment === "..")
  ) {
    throw new Error("Invalid object store key: path traversal is not allowed.")
  }
  return key
}

// simply handles the dev app to app conversion
export function sanitizeBucket(input: string): string {
  return input.replace(new RegExp(WORKSPACE_DEV_PREFIX, "g"), WORKSPACE_PREFIX)
}

/**
 * Gets a connection to the object store using the S3 SDK.
 * @param bucket the name of the bucket which blobs will be uploaded/retrieved from.
 * @param opts configuration for the object store.
 * @return an S3 object store object, check S3 Nodejs SDK for usage.
 * @constructor
 */
export function ObjectStore(
  opts: { presigning: boolean } = { presigning: false }
) {
  const config: S3ClientConfig = {
    forcePathStyle: true,
    credentials: {
      accessKeyId: env.MINIO_ACCESS_KEY!,
      secretAccessKey: env.MINIO_SECRET_KEY!,
    },
    region: env.AWS_REGION,
  }

  // for AWS Credentials using temporary session token
  if (!env.MINIO_ENABLED && env.AWS_SESSION_TOKEN) {
    config.credentials = {
      accessKeyId: env.MINIO_ACCESS_KEY!,
      secretAccessKey: env.MINIO_SECRET_KEY!,
      sessionToken: env.AWS_SESSION_TOKEN,
    }
  }

  // custom S3 is in use i.e. minio
  if (env.MINIO_URL) {
    if (opts.presigning && env.MINIO_ENABLED) {
      // IMPORTANT: Signed urls will inspect the host header of the request.
      // Normally a signed url will need to be generated with a specified host in mind.
      // To support dynamic hosts, e.g. some unknown self-hosted installation url,
      // use a predefined host. The host 'minio-service' is also forwarded to minio requests via nginx
      config.endpoint = "http://minio-service"
    } else {
      config.endpoint = env.MINIO_URL
    }
  }

  // Allow skipping TLS verification for self-signed certificates
  if (env.S3_IGNORE_SELF_SIGNED === "true") {
    const agent = new https.Agent({ rejectUnauthorized: false })
    config.requestHandler = new NodeHttpHandler({
      httpsAgent: agent,
    })
  }

  return new S3(config) as NodeJsClient<S3>
}

/**
 * Given an object store and a bucket name this will make sure the bucket exists,
 * if it does not exist then it will create it.
 */
export async function createBucketIfNotExists(
  client: any,
  bucketName: string
): Promise<{ created: boolean; exists: boolean }> {
  bucketName = sanitizeBucket(bucketName)
  try {
    await client.headBucket({
      Bucket: bucketName,
    })
    return { created: false, exists: true }
  } catch (err: any) {
    const statusCode =
      err.statusCode ||
      err.$response?.statusCode ||
      err.$metadata?.httpStatusCode
    const promises: Record<string, Promise<any> | undefined> =
      STATE.bucketCreationPromises

    if (statusCode === 403) {
      throw new Error("Access denied to object store bucket." + err)
    }

    if (promises[bucketName]) {
      await promises[bucketName]
      return { created: false, exists: true }
    }

    // Attempt to create the bucket for any headBucket failure that is not an
    // explicit access denial. This covers 404 (not found) and non-standard
    // status codes returned by S3-compatible stores such as Ceph RadosGW.
    promises[bucketName] = client
      .createBucket({
        Bucket: bucketName,
      })
      .catch((err: any) => {
        // bucket was created in the meantime by another process
        if (
          err.Code !== "BucketAlreadyOwnedByYou" &&
          err.name !== "BucketAlreadyOwnedByYou"
        ) {
          throw err
        }
      })

    try {
      await promises[bucketName]
      return { created: true, exists: false }
    } finally {
      delete promises[bucketName]
    }
  }
}

const resolveContentType = (filename: string, type?: string | null) => {
  if (type) {
    return type
  }
  const extension = filename.split(".").pop()
  return extension
    ? CONTENT_TYPE_MAP[extension.toLowerCase()]
    : CONTENT_TYPE_MAP.txt
}

const initialiseBucket = async (
  bucketName: string,
  ttl: number | undefined,
  span: tracer.Span
) => {
  const bucket = sanitizeBucket(bucketName)
  const client = ObjectStore()
  const bucketCreated = await createBucketIfNotExists(client, bucket)

  span.addTags({
    bucketCreated: bucketCreated.created,
    bucketExists: bucketCreated.exists,
  })

  if (ttl && bucketCreated.created) {
    let ttlConfig = bucketTTLConfig(bucket, ttl)
    await client.putBucketLifecycleConfiguration(ttlConfig)
  }

  return {
    bucket,
    client,
    bucketCreated,
  }
}

type StreamUploadInternalOptions = {
  client: ReturnType<typeof ObjectStore>
  bucket: string
  filename: string
  stream?: StreamTypes
  type?: string | null
  extra?: any
}

const streamUploadInternal = async ({
  client,
  bucket,
  filename,
  stream,
  type,
  extra,
}: StreamUploadInternalOptions) => {
  if (!stream) {
    throw new Error("Stream to upload is invalid/undefined")
  }

  const contentType = resolveContentType(filename, type)
  const key = sanitizeKey(filename)
  const params = {
    Bucket: bucket,
    Key: key,
    Body: stream,
    ContentType: contentType,
    ...(extra ?? {}),
  }

  const upload = new Upload({ client, params })
  const details = await upload.done()

  return {
    details,
    contentType,
  }
}
/**
 * Uploads the contents of a file given the required parameters, useful when
 * temp files in use (for example file uploaded as an attachment).
 */
export async function upload({
  bucket: bucketName,
  filename,
  path,
  type,
  metadata,
  body,
  ttl,
}: UploadParams) {
  const extension = filename.split(".").pop()

  const fileBytes = path ? (await fsp.open(path)).createReadStream() : body

  const objectStore = ObjectStore()
  const bucketCreated = await createBucketIfNotExists(objectStore, bucketName)

  if (ttl && bucketCreated.created) {
    let ttlConfig = bucketTTLConfig(bucketName, ttl)
    await objectStore.putBucketLifecycleConfiguration(ttlConfig)
  }

  let contentType = type
  const finalContentType = contentType
    ? contentType
    : extension
      ? CONTENT_TYPE_MAP[extension.toLowerCase()]
      : CONTENT_TYPE_MAP.txt
  const config: PutObjectCommandInput = {
    // windows file paths need to be converted to forward slashes for s3
    Bucket: sanitizeBucket(bucketName),
    Key: sanitizeKey(filename),
    Body: fileBytes as stream.Readable | Buffer,
    ContentType: finalContentType,
  }
  if (metadata && typeof metadata === "object") {
    // remove any nullish keys from the metadata object, as these may be considered invalid
    for (let key of Object.keys(metadata)) {
      if (!metadata[key] || typeof metadata[key] !== "string") {
        delete metadata[key]
      }
    }
    config.Metadata = metadata as Record<string, string>
  }

  const upload = new Upload({
    client: objectStore,
    params: config,
  })

  return upload.done()
}

/**
 * Similar to the upload function but can be used to send a file stream
 * through to the object store.
 */
export async function streamUpload({
  bucket: bucketName,
  stream,
  filename,
  type,
  extra,
  ttl,
}: StreamUploadParams) {
  return await tracer.trace("streamUpload", async span => {
    span.addTags({
      bucketName,
      filename,
      type,
      ttl,
    })

    const extension = filename.split(".").pop()
    span.addTags({ extension })

    const { bucket, client } = await initialiseBucket(bucketName, ttl, span)

    const { details, contentType } = await streamUploadInternal({
      client,
      bucket,
      filename,
      stream,
      type,
      extra,
    })

    const headDetails = await client.headObject({
      Bucket: bucket,
      Key: sanitizeKey(filename),
    })

    span.addTags({ contentType, contentLength: headDetails.ContentLength })
    return { ...details, ContentLength: headDetails.ContentLength }
  })
}

export async function streamUploadMany({
  bucket: bucketName,
  files,
  ttl,
}: StreamUploadManyParams) {
  const MAX_CONCURRENCY = 10
  return await tracer.trace("streamUploadMany", async span => {
    span.addTags({
      bucketName,
      ttl,
      fileCount: files.length,
    })

    if (!files.length) {
      return []
    }

    const { bucket, client } = await initialiseBucket(bucketName, ttl, span)

    const indexedFiles = files.map((file, index) => ({ ...file, index }))
    const uploadResults = new Array(files.length)

    await utils.parallelForeach(
      indexedFiles,
      async file => {
        const { details } = await streamUploadInternal({
          client,
          bucket,
          filename: file.filename,
          stream: file.stream,
          type: file.type,
          extra: file.extra,
        })
        uploadResults[file.index] = details
      },
      MAX_CONCURRENCY
    )

    return uploadResults
  })
}

/**
 * retrieves the contents of a file from the object store, if it is a known content type it
 * will be converted, otherwise it will be returned as a buffer stream.
 */
export async function retrieve(
  bucketName: string,
  filepath: string
): Promise<string | stream.Readable> {
  return await tracer.trace("retrieve", async span => {
    span.addTags({ bucketName, filepath })
    const objectStore = ObjectStore()
    const params = {
      Bucket: sanitizeBucket(bucketName),
      Key: sanitizeKey(filepath),
    }
    const response = await objectStore.getObject(params)
    if (!response.Body) {
      throw new Error("Unable to retrieve object")
    }
    span.addTags({
      contentLength: response.ContentLength,
      contentType: response.ContentType,
    })
    if (STRING_CONTENT_TYPES.includes(response.ContentType)) {
      span.addTags({ string: true })
      return response.Body.transformToString()
    } else {
      span.addTags({ string: false })
      // this typecast is required - for some reason the AWS SDK V3 defines its own "ReadableStream"
      // found in the @aws-sdk/types package which is meant to be the Node type, but due to the SDK
      // supporting both the browser and Nodejs it is a polyfill which causes a type clash with Node.
      const readableStream =
        response.Body.transformToWebStream() as ReadableStream
      return stream.Readable.fromWeb(readableStream)
    }
  })
}

export async function* listAllObjects(
  bucketName: string,
  path: string
): AsyncGenerator<S3Object> {
  const objectStore = ObjectStore()
  const list = (params: ListParams = {}) => {
    return objectStore.listObjectsV2({
      ...params,
      Bucket: sanitizeBucket(bucketName),
      Prefix: sanitizeKey(path),
    })
  }

  let isTruncated = false
  let token

  do {
    let params: ListParams = {}
    if (token) {
      params.ContinuationToken = token
    }
    const response = await list(params)
    if (response.Contents) {
      for (const obj of response.Contents) {
        yield obj
      }
    }
    isTruncated = !!response.IsTruncated
    token = response.NextContinuationToken
  } while (isTruncated && token)
}

export async function getAllFiles(bucketName: string, path: string) {
  const objects: Record<string, _Object> = {}
  await utils.parallelForeach(
    listAllObjects(bucketName, path),
    async file => {
      if (!file.Key) {
        throw new Error("file.Key must be defined")
      }

      objects[file.Key] = file
    },
    5
  )
  return objects
}

/**
 * Generate a presigned url with a default TTL of 1 hour
 */
export async function getPresignedUrl(
  bucketName: string,
  key: string,
  durationSeconds = 3600
) {
  const objectStore = ObjectStore({ presigning: true })
  const params = {
    Bucket: sanitizeBucket(bucketName),
    Key: sanitizeKey(key),
  }
  const url = await getSignedUrl(objectStore, new GetObjectCommand(params), {
    expiresIn: durationSeconds,
  })

  if (!env.MINIO_ENABLED) {
    // return the full URL to the client
    return url
  } else {
    // return the path only to the client
    // use the presigned url route to ensure the static
    // hostname will be used in the request
    const signedUrl = new URL(url)
    const path = signedUrl.pathname
    const query = signedUrl.search
    return `${SIGNED_FILE_PREFIX}${path}${query}`
  }
}

const AMZ_DATE = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/
// SigV4 presigned URLs are valid for at most 7 days
const MAX_PRESIGNED_EXPIRY_SECONDS = 7 * 24 * 60 * 60

const parseAmzDate = (value: string | null): Date | undefined => {
  const match = value?.match(AMZ_DATE)
  if (!match) {
    return undefined
  }
  const [, year, month, day, hours, minutes, seconds] = match.map(Number)
  return new Date(Date.UTC(year, month - 1, day, hours, minutes, seconds))
}

/**
 * Resolves a URL produced by getPresignedUrl back to the object it points at,
 * only if its signature is valid and has not expired. Without this check any
 * caller could read any object by writing the path themselves.
 */
export async function getSignedFileLocation(
  url: string
): Promise<{ bucket: string; path: string } | null> {
  const location = extractBucketAndPath(url)
  if (!location) {
    return null
  }
  const params = new URL(url, "http://localhost").searchParams
  const signature = params.get("X-Amz-Signature")
  const signingDate = parseAmzDate(params.get("X-Amz-Date"))
  const expiresIn = Number(params.get("X-Amz-Expires"))
  if (!signature || !signingDate || !Number.isInteger(expiresIn)) {
    return null
  }
  if (
    expiresIn <= 0 ||
    expiresIn > MAX_PRESIGNED_EXPIRY_SECONDS ||
    signingDate.getTime() + expiresIn * 1000 < Date.now()
  ) {
    return null
  }

  let path: string
  try {
    path = decodeURIComponent(location.path)
  } catch {
    return null
  }
  const expectedUrl = await getSignedUrl(
    ObjectStore({ presigning: true }),
    new GetObjectCommand({
      Bucket: sanitizeBucket(location.bucket),
      Key: sanitizeKey(path),
    }),
    { expiresIn, signingDate }
  )
  const encoder = new TextEncoder()
  const expected = encoder.encode(
    new URL(expectedUrl).searchParams.get("X-Amz-Signature") || ""
  )
  const actual = encoder.encode(signature)
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    return null
  }
  return { bucket: location.bucket, path }
}

/**
 * Same as retrieval function but puts to a temporary file.
 */
export async function retrieveToTmp(bucketName: string, filepath: string) {
  return await tracer.trace("retrieveToTmp", async span => {
    span.addTags({ bucketName, filepath })
    bucketName = sanitizeBucket(bucketName)
    filepath = sanitizeKey(filepath)
    const data = await retrieve(bucketName, filepath)
    const outputPath = join(budibaseTempDir(), v4())
    span.addTags({ outputPath })
    if (data instanceof stream.Readable) {
      span.addTags({ stream: true })
      await pipeline(data, fs.createWriteStream(outputPath))
    } else {
      span.addTags({ stream: false })
      fs.writeFileSync(outputPath, data)
    }
    return outputPath
  })
}

export async function retrieveDirectory(
  bucketName: string,
  path: string,
  toExclude?: RegExp[]
) {
  return await tracer.trace("retrieveDirectory", async span => {
    span.addTags({ bucketName, path })

    let writePath = join(budibaseTempDir(), v4())
    await fsp.mkdir(writePath, { recursive: true })

    let numObjects = 0
    await utils.parallelForeach(
      listAllObjects(bucketName, path),
      async object => {
        const { Key } = object
        if (!Key || toExclude?.some(x => x.test(Key))) {
          return
        }

        numObjects++
        await tracer.trace("retrieveDirectory.object", async span => {
          const filename = object.Key!
          span.addTags({ filename })

          const writeTarget = getSafeRetrieveDirectoryPath(writePath, filename)
          if (!writeTarget) {
            span.addTags({ skippedUnsafePath: true })
            return
          }

          const { stream } = await getReadStream(bucketName, filename)
          if (!fs.existsSync(writeTarget.dir)) {
            await fsp.mkdir(writeTarget.dir, { recursive: true })
          }
          await pipeline(
            stream,
            fs.createWriteStream(writeTarget.path, {
              mode: 0o644,
            })
          )
        })
      },
      5 /* max concurrency */
    )

    span.addTags({ numObjects })
    return writePath
  })
}

export function getSafeRetrieveDirectoryPath(writePath: string, key: string) {
  const root = resolve(writePath)
  const target = resolve(root, ...key.split("/"))
  const isWithinRoot = target === root || target.startsWith(`${root}${sep}`)

  if (!isWithinRoot) {
    return undefined
  }

  return {
    dir: dirname(target),
    path: target,
  }
}

/**
 * Delete a single file.
 */
export async function deleteFile(bucketName: string, filepath: string) {
  const objectStore = ObjectStore()
  await createBucketIfNotExists(objectStore, bucketName)
  const params = {
    Bucket: bucketName,
    Key: sanitizeKey(filepath),
  }
  return objectStore.deleteObject(params)
}

export async function deleteFiles(bucketName: string, filepaths: string[]) {
  const objectStore = ObjectStore()
  await createBucketIfNotExists(objectStore, bucketName)
  const params = {
    Bucket: bucketName,
    Delete: {
      Objects: filepaths.map((path: any) => ({ Key: sanitizeKey(path) })),
    },
  }
  return objectStore.deleteObjects(params)
}

/**
 * Delete a path, including everything within.
 */
export async function deleteFolder(
  bucketName: string,
  folder: string
): Promise<any> {
  bucketName = sanitizeBucket(bucketName)
  folder = sanitizeKey(folder)
  const client = ObjectStore()
  const listParams = {
    Bucket: bucketName,
    Prefix: folder,
  }

  const existingObjectsResponse = await client.listObjects(listParams)
  if (existingObjectsResponse.Contents?.length === 0) {
    return
  }
  const deleteParams: { Bucket: string; Delete: { Objects: any[] } } = {
    Bucket: bucketName,
    Delete: {
      Objects: [],
    },
  }

  existingObjectsResponse.Contents?.forEach((content: any) => {
    deleteParams.Delete.Objects.push({ Key: content.Key })
  })

  if (deleteParams.Delete.Objects.length) {
    const deleteResponse = await client.deleteObjects(deleteParams)
    // can only empty 1000 items at once
    if (deleteResponse.Deleted?.length === 1000) {
      return deleteFolder(bucketName, folder)
    }
  }
}

export async function uploadDirectory(
  bucketName: string,
  localPath: string,
  bucketPath: string
) {
  return await tracer.trace("uploadDirectory", async span => {
    span.addTags({ bucketName, localPath, bucketPath })
    bucketName = sanitizeBucket(bucketName)
    bucketPath = sanitizeKey(bucketPath)
    const files = await fsp.readdir(localPath, { withFileTypes: true })
    span.addTags({ numFiles: files.length })
    for (const file of files) {
      const path = sanitizeKey(join(bucketPath, file.name))
      const local = join(localPath, file.name)
      if (file.isDirectory()) {
        await uploadDirectory(bucketName, local, path)
      } else {
        await streamUpload({
          bucket: bucketName,
          filename: path,
          stream: fs.createReadStream(local),
        })
      }
    }
    return files
  })
}

export async function downloadTarballDirect(
  url: string,
  path: string,
  headers = {},
  { followRedirects = true }: { followRedirects?: boolean } = {}
) {
  path = sanitizeKey(path)
  const response = await fetchWithBlacklist(
    url,
    { headers },
    { followRedirects }
  )
  if (!response.ok) {
    throw new Error(`unexpected response ${response.statusText}`)
  }

  await extractStream(response.body, { cwd: path })
}

export async function downloadTarball(
  url: string,
  bucketName: string,
  path: string
) {
  bucketName = sanitizeBucket(bucketName)
  path = sanitizeKey(path)
  const response = await fetchWithBlacklist(url)
  if (!response.ok) {
    throw new Error(`unexpected response ${response.statusText}`)
  }

  const tmpPath = join(budibaseTempDir(), path)
  await fsp.mkdir(tmpPath, { recursive: true })
  await extractStream(response.body, { cwd: tmpPath })
  if (!env.isTest() && env.SELF_HOSTED) {
    await uploadDirectory(bucketName, tmpPath, path)
  }
  // return the temporary path incase there is a use for it
  return tmpPath
}

export async function getReadStream(
  bucketName: string,
  path: string
): Promise<{ stream: Readable; contentLength?: number; contentType?: string }> {
  return await tracer.trace("getReadStream", async span => {
    bucketName = sanitizeBucket(bucketName)
    path = sanitizeKey(path)
    span.addTags({ bucketName, path })
    const client = ObjectStore()
    const params = {
      Bucket: bucketName,
      Key: path,
    }
    const response = await client.getObject(params)
    if (!response.Body || !(response.Body instanceof stream.Readable)) {
      throw new Error("Unable to retrieve stream - invalid response")
    }
    span.addTags({
      contentLength: response.ContentLength,
      contentType: response.ContentType,
    })
    return {
      stream: response.Body,

      contentLength: response.ContentLength,
      contentType: response.ContentType,
    }
  })
}

export async function getObjectMetadata(
  bucket: string,
  path: string
): Promise<HeadObjectCommandOutput> {
  bucket = sanitizeBucket(bucket)
  path = sanitizeKey(path)

  const client = ObjectStore()
  const params = {
    Bucket: bucket,
    Key: path,
  }

  try {
    return await client.headObject(params)
  } catch (err: any) {
    throw new Error("Unable to retrieve metadata from object")
  }
}

export async function objectExists(
  bucket: string,
  path: string
): Promise<boolean> {
  bucket = sanitizeBucket(bucket)
  path = sanitizeKey(path)

  const client = ObjectStore()
  const params = {
    Bucket: bucket,
    Key: path,
  }

  try {
    await client.headObject(params)
    return true
  } catch (err: any) {
    const statusCode =
      err.statusCode ||
      err.$response?.statusCode ||
      err.$metadata?.httpStatusCode
    if (statusCode === 404) {
      return false
    }
    // Re-throw non-404 errors (access denied, network issues, etc.)
    throw err
  }
}

/*
Given a signed url like '/files/signed/tmp-files-attachments/app_123456/myfile.txt' extract
the bucket and the path from it
*/
export function extractBucketAndPath(
  url: string
): { bucket: string; path: string } | null {
  const baseUrl = url.split("?")[0]

  const regex = new RegExp(
    `^${SIGNED_FILE_PREFIX}/(?<bucket>[^/]+)/(?<path>.+)$`
  )
  const match = baseUrl.match(regex)

  if (match && match.groups) {
    const { bucket, path } = match.groups
    return { bucket, path }
  }

  return null
}
