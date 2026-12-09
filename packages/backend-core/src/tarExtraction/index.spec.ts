import fs from "fs"
import os from "os"
import path from "path"
import * as tar from "tar"
import { extract, extractStream } from "."

describe("safe TAR extraction", () => {
  let fixturePath: string
  let archivePath: string
  let destinationPath: string

  // We create an attack tarball that contains a symlink
  // and a hardlink to a file outside of the extraction directory.
  // The extraction functions should skip these links
  // and only extract the safe files.
  beforeEach(async () => {
    fixturePath = fs.mkdtempSync(path.join(os.tmpdir(), "bb-archive-"))
    const sourcePath = path.join(fixturePath, "source")
    archivePath = path.join(fixturePath, "archive.tar.gz")
    destinationPath = path.join(fixturePath, "extracted")

    fs.mkdirSync(path.join(sourcePath, "nested"), { recursive: true })
    fs.mkdirSync(destinationPath, { recursive: true })
    fs.writeFileSync(
      path.join(sourcePath, "nested", "file.txt"),
      "safe content"
    )
    fs.linkSync(
      path.join(sourcePath, "nested", "file.txt"),
      path.join(sourcePath, "hardlink.txt")
    )
    fs.symlinkSync(".", path.join(sourcePath, "directory-link"))
    fs.symlinkSync(
      "directory-link/nested/file.txt",
      path.join(sourcePath, "link.txt")
    )

    await tar.create(
      { cwd: sourcePath, file: archivePath, gzip: true, jobs: 1 },
      ["nested/file.txt", "hardlink.txt", "directory-link", "link.txt"]
    )
  })

  afterEach(() => {
    fs.rmSync(fixturePath, { recursive: true, force: true })
  })

  function expectSafeContents() {
    expect(fs.readdirSync(destinationPath)).toEqual(["nested"])
    expect(
      fs.readFileSync(path.join(destinationPath, "nested", "file.txt"), "utf8")
    ).toBe("safe content")
  }

  it("skips links during asynchronous file extraction", async () => {
    await extract({ file: archivePath, cwd: destinationPath })
    expectSafeContents()
  })

  it("skips links during synchronous file extraction", () => {
    extract({ file: archivePath, cwd: destinationPath, sync: true })
    expectSafeContents()
  })

  it("skips links during gzip stream extraction", async () => {
    await extractStream(fs.createReadStream(archivePath), {
      cwd: destinationPath,
    })
    expectSafeContents()
  })
})
