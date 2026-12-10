import fetch from "node-fetch"
import { tarExtraction } from "@budibase/backend-core"
import fs from "fs"
import os from "os"
import { join } from "path"
import { processStringSync } from "@budibase/string-templates"
import { SVELTE_VERSION } from "./svelteVersion"

const HBS_FILES = ["package.json.hbs", "schema.json.hbs", "README.md.hbs"]

async function getSkeletonUrl(type: string) {
  const resp = await fetch(
    "https://api.github.com/repos/budibase/budibase-skeleton/releases/latest"
  )
  if (resp.status >= 300) {
    throw new Error("Failed to retrieve skeleton metadata")
  }
  const json = (await resp.json()) as { assets: any[] }
  for (let asset of json["assets"]) {
    if (asset.name && asset.name.includes(type)) {
      return asset["browser_download_url"]
    }
  }
  throw new Error("No skeleton found in latest release.")
}

export async function getSkeleton(type: string, name: string) {
  const url = await getSkeletonUrl(type)
  const response = await fetch(url)
  if (!response.ok) {
    throw new Error(`Failed to download skeleton (HTTP ${response.status})`)
  }

  const temporaryDirectory = fs.mkdtempSync(
    join(os.tmpdir(), "budibase-skeleton-")
  )
  try {
    const tarballFile = join(temporaryDirectory, "skeleton.tar.gz")
    const archive = new Uint8Array(await response.arrayBuffer())
    fs.writeFileSync(tarballFile, archive)
    fs.mkdirSync(name)
    await tarExtraction.extract({ file: tarballFile, cwd: name })
  } finally {
    fs.rmSync(temporaryDirectory, { recursive: true, force: true })
  }
}

export async function fleshOutSkeleton(
  type: string,
  name: string,
  description: string,
  version: string
) {
  for (let file of HBS_FILES) {
    const oldFile = join(name, file),
      newFile = join(name, file.substring(0, file.length - 4))
    const hbsContents = fs.readFileSync(oldFile, "utf8")
    if (!hbsContents) {
      continue
    }
    const output = processStringSync(hbsContents, {
      name,
      description,
      version,
    })
    // Pin Svelte to the exact version the builder uses to avoid
    // runtime incompatibility crashes. See BUDI-19842.
    if (file === "package.json.hbs") {
      const pkg = JSON.parse(output)
      if (pkg.dependencies?.svelte || pkg.peerDependencies?.svelte) {
        if (!pkg.dependencies) pkg.dependencies = {}
        if (!pkg.peerDependencies) pkg.peerDependencies = {}
        pkg.dependencies.svelte = SVELTE_VERSION
        pkg.peerDependencies.svelte = SVELTE_VERSION
      }
      fs.writeFileSync(newFile, JSON.stringify(pkg, null, 2) + "\n")
    } else {
      fs.writeFileSync(newFile, output)
    }
    fs.rmSync(oldFile)
  }
}
