import { join } from "path"
import { gte, valid } from "semver"
import { env, objectStore } from "@budibase/backend-core"
import type { Workspace } from "@budibase/types"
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

export const usesBundledClient = (version: string) => {
  const release = valid(version?.replace(/-cloud(?:\.\d+)?$/, ""))
  return !!release && gte(release, "3.24.0")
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
