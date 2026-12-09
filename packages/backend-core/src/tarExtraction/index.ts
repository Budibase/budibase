import { Stats } from "fs"
import { pipeline } from "stream/promises"
import * as tar from "tar"

const filterArchiveLinks = () => ({
  filter: (_path: string, entry: Stats | tar.ReadEntry) =>
    !("type" in entry) ||
    (entry.type !== "Link" && entry.type !== "SymbolicLink"),
})

type FileOptions = {
  file: string
  cwd: string
  sync?: boolean
}

export function extract(options: FileOptions) {
  return tar.extract({
    file: options.file,
    cwd: options.cwd,
    sync: options.sync,
    ...filterArchiveLinks(),
  })
}

export async function extractStream(
  input: NodeJS.ReadableStream,
  options: { cwd: string }
) {
  await pipeline(
    input,
    tar.extract({
      cwd: options.cwd,
      ...filterArchiveLinks(),
    }) as NodeJS.WritableStream
  )
}
