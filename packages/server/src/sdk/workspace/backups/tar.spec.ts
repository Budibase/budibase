import fsp from "fs/promises"
import { tmpdir } from "os"
import { join } from "path"
import { budibaseTempDir } from "../../../utilities/budibaseDir"
import { tarFilesToTmp } from "./tar"

jest.mock("../../../utilities/budibaseDir")

describe("tarFilesToTmp", () => {
  it("rejects missing export files and removes the incomplete archive", async () => {
    const tmpDir = await fsp.mkdtemp(join(tmpdir(), "export-test-"))
    jest.mocked(budibaseTempDir).mockReturnValue(tmpDir)
    try {
      await expect(
        tarFilesToTmp({ tmpDir, files: ["manifest.json"] })
      ).rejects.toThrow()
      expect(await fsp.readdir(tmpDir)).toEqual([])
    } finally {
      await fsp.rm(tmpDir, { recursive: true, force: true })
    }
  })
})
