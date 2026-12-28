import { SupportedFileType } from "@budibase/types"
import { resolveFileType } from "../../../steps/ai/extractFileType"

describe("resolveFileType", () => {
  const allowedTypes = Object.values(SupportedFileType)

  it.each([
    ["report.pdf", "application/pdf", SupportedFileType.PDF],
    [
      "attachments/scan.JPG",
      " IMAGE/JPEG ; charset=utf-8",
      SupportedFileType.JPG,
    ],
    ["scan.jpeg", "image/jpg", SupportedFileType.JPEG],
    ["report.pdf", "application/x-pdf", SupportedFileType.PDF],
    ["scan.png", undefined, SupportedFileType.PNG],
    ["scan.png", "application/octet-stream", SupportedFileType.PNG],
    ["report.pdf", "binary/octet-stream", SupportedFileType.PDF],
  ] as const)("resolves %s with %s", (fileName, contentType, expected) => {
    expect(resolveFileType({ fileName, contentType, allowedTypes })).toBe(
      expected
    )
  })

  it.each([
    ["scan.png", "application/pdf"],
    ["report.pdf", "image/jpg"],
    ["report.txt", "application/octet-stream"],
    ["pdf", "application/pdf"],
  ])("rejects %s with %s", (fileName, contentType) => {
    expect(
      resolveFileType({ fileName, contentType, allowedTypes })
    ).toBeUndefined()
  })

  it("rejects a supported type outside the caller's allowlist", () => {
    expect(
      resolveFileType({
        fileName: "scan.png",
        contentType: "image/png",
        allowedTypes: [SupportedFileType.PDF],
      })
    ).toBeUndefined()
  })
})
