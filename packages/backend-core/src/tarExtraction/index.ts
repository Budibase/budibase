import * as tar from "tar"

const filterArchiveLinks = (
  _path: string,
  entry: tar.ReadEntry | tar.ReadEntrySync
) => entry.type !== "Link" && entry.type !== "SymbolicLink"

interface FileOptions {
  file: string
  cwd: string
  sync?: boolean
}

export function extract(options: FileOptions) {
  const extractOptions = {
    file: options.file,
    cwd: options.cwd,
    filter: filterArchiveLinks,
  }
  if (options.sync) {
    return tar.extractSync(extractOptions)
  }
  return tar.extract(extractOptions)
}

export function extractStream(
  input: NodeJS.ReadableStream,
  options: { cwd: string }
) {
  const chunks = async function* () {
    for await (const chunk of input) {
      const bytes = typeof chunk === "string" ? Buffer.from(chunk) : chunk
      yield new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    }
  }

  return tar.extract({
    input: chunks(),
    cwd: options.cwd,
    filter: filterArchiveLinks,
  })
}
