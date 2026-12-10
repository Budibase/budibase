const fs = require("fs")
const path = require("path")
const { execSync } = require("child_process")

// Get the version argument from the command line
const version = process.argv[2]
if (!version) {
  console.error("Usage: node update-workspace-dependencies.js <version>")
  process.exit(1)
}

const output = execSync("yarn workspaces list --verbose --json", {
  encoding: "utf-8",
})
const workspaces = output
  .trim()
  .split("\n")
  .map(line => JSON.parse(line))

workspaces
  .filter(workspace => workspace.mismatchedWorkspaceDependencies.length)
  .forEach(({ location, mismatchedWorkspaceDependencies }) => {
    const packageJsonPath = path.join(location, "package.json")
    const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, "utf-8"))
    let hasChanges = false

    mismatchedWorkspaceDependencies.forEach(descriptor => {
      const dependency = descriptor.slice(0, descriptor.indexOf("@", 1))
      if (packageJson.dependencies?.[dependency]) {
        packageJson.dependencies[dependency] = version
        hasChanges = true
      }
      if (packageJson.devDependencies?.[dependency]) {
        packageJson.devDependencies[dependency] = version
        hasChanges = true
      }
      if (packageJson.peerDependencies?.[dependency]) {
        packageJson.peerDependencies[dependency] = version
        hasChanges = true
      }
    })

    // Write changes to package.json if there are any
    if (hasChanges) {
      fs.writeFileSync(
        packageJsonPath,
        JSON.stringify(packageJson, null, 2) + "\n"
      )
    }
  })

const rootPackageJson = JSON.parse(fs.readFileSync("package.json", "utf-8"))
delete rootPackageJson["resolutions"]
fs.writeFileSync(
  "package.json",
  JSON.stringify(rootPackageJson, null, 2) + "\n"
)
