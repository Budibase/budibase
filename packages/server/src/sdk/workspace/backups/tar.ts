import fsp from "fs/promises"
import { join } from "path"
import * as tar from "tar"
import { v4 as uuid } from "uuid"
import { budibaseTempDir } from "../../../utilities/budibaseDir"

export const tarFilesToTmp = async ({
  tmpDir,
  files,
}: {
  tmpDir: string
  files: string[]
}) => {
  const file = join(budibaseTempDir(), `${uuid()}.tar.gz`)
  try {
    await tar.create({ gzip: true, file, cwd: tmpDir, strict: true }, files)
    return file
  } catch (err) {
    await fsp.rm(file, { force: true })
    throw err
  }
}
