import { context, env, objectStore } from "@budibase/backend-core"
import fs from "fs"
import { join } from "path"
import { ObjectStoreBuckets } from "../../constants"
import environment from "../../environment"
import { budibaseTempDir } from "../budibaseDir"
import { deleteFolderFileSystem, TOP_LEVEL_PATH } from "./filesystem"
import { shouldServeLocally, updateClientLibrary } from "./clientLibrary"

export const NODE_MODULES_PATH = join(TOP_LEVEL_PATH, "node_modules")

/**
 * Uploads the latest client library to the object store.
 * @param appId The ID of the app which is being created.
 * @return once promise completes app resources should be ready in object store.
 */
export const uploadAppFiles = async (appId: string) => {
  if (env.isTest() && !environment.UPLOAD_APPS_FILES_ON_TEST) {
    // We don't need the real data on tests, and parallel workspace creation is making all tests really slow
    return
  }
  await updateClientLibrary(appId)
}

/**
 * Removes all of the assets created for an app in the object store.
 * @param appId The ID of the app which is being deleted.
 * @return once promise completes the app resources will be removed from object store.
 */
export const deleteAppFiles = async (appId: string) => {
  await objectStore.deleteFolder(ObjectStoreBuckets.APPS, `${appId}/`)
}

const manifestFilename = "manifest.json"

export const getBundledComponentLibraryManifest = () => {
  const paths = [
    join(TOP_LEVEL_PATH, "packages/client", manifestFilename),
    join(TOP_LEVEL_PATH, "client", manifestFilename),
    join(process.cwd(), "client", manifestFilename),
  ]
  for (const path of paths) {
    if (fs.existsSync(path)) {
      if (env.isDev()) delete require.cache[require.resolve(path)]
      return require(path)
    }
  }
  throw new Error(
    `Unable to find ${manifestFilename} in the bundled client (may need to build).`
  )
}

/**
 * Retrieves component libraries from object store (or tmp symlink if in local)
 */
export const getComponentLibraryManifest = async (library: string) => {
  const appId = context.getWorkspaceId()
  const filename = manifestFilename

  if (await shouldServeLocally()) {
    return getBundledComponentLibraryManifest()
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
