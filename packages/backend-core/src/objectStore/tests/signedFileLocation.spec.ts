import env from "../../environment"
import { testEnv } from "../../../tests/extra"
import { getPresignedUrl, getSignedFileLocation } from "../objectStore"

jest.unmock("@aws-sdk/client-s3")
jest.unmock("@aws-sdk/s3-request-presigner")
jest.unmock("@smithy/node-http-handler")

describe("getSignedFileLocation", () => {
  const bucket = "prod-budi-app-assets"
  const path = "app_123/attachments/file.txt"

  beforeEach(() => {
    testEnv.withMinio()
    env._set("MINIO_ACCESS_KEY", "access-key")
    env._set("MINIO_SECRET_KEY", "secret-key")
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  it("resolves a URL signed by getPresignedUrl", async () => {
    const url = await getPresignedUrl(bucket, path)

    expect(await getSignedFileLocation(url)).toEqual({ bucket, path })
  })

  it("rejects an unsigned path", async () => {
    expect(
      await getSignedFileLocation(`/files/signed/${bucket}/app_123/secret.txt`)
    ).toBeNull()
  })

  it.each([
    ["bucket", "/files/signed/prod-budi-app-assets/", "/files/signed/backups/"],
    ["path", "app_123/", "app_456/"],
    [
      "signature",
      /X-Amz-Signature=[0-9a-f]+/,
      "X-Amz-Signature=" + "0".repeat(64),
    ],
    ["expiry", /X-Amz-Expires=\d+/, "X-Amz-Expires=999999"],
  ])(
    "rejects a signed URL with a changed %s",
    async (_, search, replacement) => {
      const url = await getPresignedUrl(bucket, path)

      expect(
        await getSignedFileLocation(url.replace(search, replacement))
      ).toBeNull()
    }
  )

  it("rejects an expired signed URL", async () => {
    const url = await getPresignedUrl(bucket, path, 60)
    jest.useFakeTimers({ now: Date.now() + 61_000 })

    expect(await getSignedFileLocation(url)).toBeNull()
  })
})
