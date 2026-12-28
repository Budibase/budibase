import { join } from "path"
import { gte, valid } from "semver"
import { env, objectStore } from "@budibase/backend-core"
import type { ClientCompatibility, Workspace } from "@budibase/types"
import { TOP_LEVEL_PATH } from "./filesystem"

export const GLOBAL_CLIENT_ASSET_ID = "global"

export const clientAssetRoot = (file: string) => {
  if (env.isDev() || env.isTest()) {
    const client = join(TOP_LEVEL_PATH, "packages", "client")
    return file === "manifest.json" ? client : join(client, "dist")
  }
  return join(TOP_LEVEL_PATH, "client")
}

export const getBundledManifest = () => {
  const path = join(clientAssetRoot("manifest.json"), "manifest.json")
  if (env.isDev()) {
    delete require.cache[require.resolve(path)]
  }
  return require(path)
}

const releaseVersion = (version: string) =>
  valid(version?.replace(/-cloud(?:\.\d+)?$/, ""))

export const usesBundledClient = (version: string) => {
  const release = releaseVersion(version)
  return !!release && gte(release, "3.24.0")
}

export const getClientCompatibility = (
  workspace: Workspace
): ClientCompatibility | undefined => {
  const version = releaseVersion(
    workspace.clientCompatibilityVersion ?? workspace.version
  )
  // Local builds have no release version.
  if (!version || version === "0.0.0") {
    return undefined
  }
  return {
    additiveColumns: gte(version, "4.6.0"),
    submenuLinks: gte(version, "4.6.0"),
    debounceNumberFields: gte(version, "3.38.1"),
  }
}

// A previous version in the automatic range would resolve to the same bundle.
export const getRevertableVersion = ({ revertableVersion }: Workspace) =>
  revertableVersion && !usesBundledClient(revertableVersion)
    ? revertableVersion
    : undefined

export const getClientMetadata = (workspace: Workspace) => {
  if (!usesBundledClient(workspace.version)) {
    return { ...workspace, upgradableVersion: env.VERSION }
  }
  return {
    ...workspace,
    version: env.VERSION,
    upgradableVersion: env.VERSION,
    revertableVersion: getRevertableVersion(workspace),
    features: {
      ...workspace.features,
      skeletonLoader: getBundledManifest().features.skeletonLoader,
    },
  }
}

export const getClientAssets = async (workspace: Workspace) => {
  const bundled = usesBundledClient(workspace.version)
  const version = bundled ? env.VERSION : workspace.version
  const assetId = bundled ? GLOBAL_CLIENT_ASSET_ID : workspace.appId
  return {
    clientLibPath: await objectStore.clientLibraryUrl(assetId, version),
    clientCacheKey: await objectStore.getClientCacheKey(version),
  }
}
