const sharedDependencies = [
  "@sveltejs/vite-plugin-svelte",
  "esbuild",
  "jest",
  "sanitize-html",
  "svelte",
  "svelte-check",
  "typescript",
  "vite",
]

module.exports = {
  constraints: ({ Yarn }) => {
    for (const ident of sharedDependencies) {
      const dependencies = Yarn.dependencies({ ident }).filter(
        dependency => dependency.type !== "peerDependencies"
      )
      const ranges = new Set(dependencies.map(dependency => dependency.range))
      if (ranges.size > 1) {
        for (const dependency of dependencies) {
          dependency.error(
            `${ident} uses ${dependency.range} here. Align versions across workspaces (${[...ranges].join(", ")}).`
          )
        }
      }
    }
  },
}
