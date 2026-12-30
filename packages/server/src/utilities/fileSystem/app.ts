import { context, objectStore } from "@budibase/backend-core"
import { join } from "path"
import { ObjectStoreBuckets } from "../../constants"
import { budibaseTempDir } from "../budibaseDir"
import { getBundledManifest, usesBundledClient } from "./clientVersion"
import { deleteFolderFileSystem } from "./filesystem"
import { shouldServeLocally, updateClientLibrary } from "./clientLibrary"

/**
 * Removes all of the assets created for an app in the object store.
 * @param appId The ID of the app which is being deleted.
 * @return once promise completes the app resources will be removed from object store.
 */
export const deleteAppFiles = async (appId: string) => {
  await objectStore.deleteFolder(ObjectStoreBuckets.APPS, `${appId}/`)
}

/**
 * Pinned workspaces keep their stored manifest until a manual upgrade.
 */
export const getComponentLibraryManifest = async ({
  library,
  version,
}: {
  library: string
  version: string
}) => {
  const appId = context.getWorkspaceId()
  const filename = "manifest.json"

  if (usesBundledClient(version) || (await shouldServeLocally())) {
    return getBundledManifest()
  }

  if (!appId) {
    throw new Error("No app ID found - cannot get component libraries")
  }

  const isMissingObject = (error: unknown) => {
    if (!error || typeof error !== "object") {
      return false
    }
    const err = error as {
      name?: unknown
      Code?: unknown
      $metadata?: {
        httpStatusCode?: unknown
      }
    }
    return (
      err.name === "NoSuchKey" ||
      err.Code === "NoSuchKey" ||
      err.$metadata?.httpStatusCode === 404
    )
  }

  let resp
  let path
  try {
    // Try to load the manifest from the new file location
    path = join(appId, filename)
    resp = await objectStore.retrieve(ObjectStoreBuckets.APPS, path)
  } catch (error) {
    console.error(
      `component-manifest-objectstore=failed appId=${appId} path=${path}`,
      error
    )
    // Fallback to loading it from the old location for old apps
    path = join(appId, "node_modules", library, "package", filename)
    try {
      resp = await objectStore.retrieve(ObjectStoreBuckets.APPS, path)
    } catch (fallbackError) {
      if (!isMissingObject(error) || !isMissingObject(fallbackError)) {
        throw fallbackError
      }
      console.error(
        `component-manifest-legacy-objectstore=failed appId=${appId} path=${path}`,
        fallbackError
      )
      return updateClientLibrary(appId)
    }
  }
  if (typeof resp !== "string") {
    resp = resp.toString()
  }
  return JSON.parse(resp)
}

/**
 * Given a set of app IDs makes sure file system is cleared of any of their temp info.
 */
export const cleanup = (appIds: string[]) => {
  for (let appId of appIds) {
    const path = join(budibaseTempDir(), appId)
    deleteFolderFileSystem(path)
  }
}
