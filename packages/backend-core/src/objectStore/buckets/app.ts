import qs from "querystring"
import type { PWAManifestImage } from "@budibase/types"
import { DEFAULT_TENANT_ID, getTenantId } from "../../context"
import { getDevWorkspaceID, getProdWorkspaceID } from "../../docIds/conversions"
import env from "../../environment"
import * as cloudfront from "../cloudfront"
import * as objectStore from "../objectStore"

export function clientLibraryPath(workspaceId: string) {
  return `${objectStore.sanitizeKey(workspaceId)}/budibase-client.js`
}
export function client3rdPartyLibrary(workspaceId: string, file: string) {
  return `${objectStore.sanitizeKey(workspaceId)}/${file}`
}

export async function clientLibraryUrl(workspaceId: string, version: string) {
  return `/api/assets/${workspaceId}/client?${await getClientCacheKey(version)}`
}

export async function getClientCacheKey(version: string) {
  let tenantId,
    qsParams: {
      version: string
      tenantId?: string
    }
  try {
    tenantId = getTenantId()
  } finally {
    qsParams = {
      version,
    }
  }
  if (tenantId && tenantId !== DEFAULT_TENANT_ID) {
    qsParams.tenantId = tenantId
  }
  return qs.encode(qsParams)
}

export async function getAppFileUrl(s3Key: string) {
  if (env.CLOUDFRONT_CDN) {
    return cloudfront.getPresignedUrl(s3Key)
  } else {
    return await objectStore.getPresignedUrl(env.APPS_BUCKET_NAME, s3Key)
  }
}

const getAbsoluteAppFilePrefix = () => {
  if (env.CLOUDFRONT_CDN) {
    return cloudfront.getUrl("")
  }
  if (env.MINIO_ENABLED) {
    return undefined
  }
  // ObjectStore uses path-style S3 URLs with the bucket before the key.
  const endpoint = new URL(
    env.MINIO_URL || `https://s3.${env.AWS_REGION}.amazonaws.com`
  )
  return `${endpoint.href.replace(/\/$/, "")}/${env.APPS_BUCKET_NAME}/`
}

const getPWAIconKey = (src: string) => {
  const signedIcon = objectStore.extractBucketAndPath(src)
  if (signedIcon) {
    return signedIcon.bucket === env.APPS_BUCKET_NAME
      ? decodeURIComponent(signedIcon.path)
      : undefined
  }
  if (!/^https?:\/\//i.test(src)) {
    return src
  }
  const prefix = getAbsoluteAppFilePrefix()
  if (!prefix || !src.startsWith(prefix)) {
    return undefined
  }
  return decodeURIComponent(src.slice(prefix.length).split("?")[0])
}

export function getPWAIconSource({
  src,
  workspaceId,
}: {
  src: string
  workspaceId: string
}): string | undefined {
  try {
    const key = getPWAIconKey(src)
    if (!key || !/\.(png|jpe?g|webp)$/i.test(key)) {
      return undefined
    }

    const sanitizedKey = objectStore.sanitizeKey(key)
    const prodWorkspaceId = getProdWorkspaceID(workspaceId)
    const prefix = `${prodWorkspaceId}/pwa/`
    const devPrefix = `${getDevWorkspaceID(prodWorkspaceId)}/pwa/`
    const normalizedKey = key.startsWith(devPrefix)
      ? `${prefix}${key.slice(devPrefix.length)}`
      : key
    if (sanitizedKey === normalizedKey && sanitizedKey.startsWith(prefix)) {
      return sanitizedKey
    }
  } catch (_error) {
    return undefined
  }
  return undefined
}

export async function enrichPWAImages({
  images,
  workspaceId,
}: {
  images: PWAManifestImage[]
  workspaceId: string
}): Promise<PWAManifestImage[]> {
  const validImages = images.flatMap(image => {
    const src = getPWAIconSource({ src: image.src, workspaceId })
    return src ? [{ ...image, src }] : []
  })

  const signedImages = await Promise.allSettled(
    validImages.map(async image => ({
      ...image,
      src: await getAppFileUrl(image.src),
      type: image.type || "image/png",
    }))
  )
  return signedImages.flatMap(result =>
    result.status === "fulfilled" ? [result.value] : []
  )
}
