import { Upload } from "@aws-sdk/lib-storage"
import { PassThrough } from "stream"
import { structures } from "../../../tests"
import {
  downloadTarball,
  downloadTarballDirect,
  getSafeRetrieveDirectoryPath,
  sanitizeKey,
  streamUpload,
  streamUploadMany,
  upload,
  uploadDirectory,
} from "../objectStore"
import { fetchWithBlacklist } from "../../utils/outboundFetch"

// Get mock instances
const mockUpload = Upload as jest.MockedClass<typeof Upload>
const fetchWithBlacklistMock = fetchWithBlacklist as jest.MockedFunction<
  typeof fetchWithBlacklist
>

jest.mock("../../utils/outboundFetch", () => ({
  fetchWithBlacklist: jest.fn(),
}))

describe("objectStore", () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  describe("sanitizeKey", () => {
    it("rejects traversal path segments", () => {
      expect(() => sanitizeKey("app_123/files/../../etc/passwd")).toThrow(
        "Invalid object store key"
      )
      expect(() => sanitizeKey("app_123/files/./config.json")).toThrow(
        "Invalid object store key"
      )
    })

    it("allows dots in ordinary path segments", () => {
      expect(sanitizeKey("app_123/files/config.backup.json")).toBe(
        "app_123/files/config.backup.json"
      )
    })
  })

  describe("uploadDirectory", () => {
    it.each([
      "tenant-attacker/../tenant-victim/existing-plugin",
      "tenant-attacker\\..\\tenant-victim\\existing-plugin",
    ])(
      "rejects a traversal-bearing destination prefix: %s",
      async bucketPath => {
        await expect(
          uploadDirectory("plugins", "/unused", bucketPath)
        ).rejects.toThrow("Invalid object store key")
      }
    )
  })

  describe("getSafeRetrieveDirectoryPath", () => {
    it("resolves safe object keys under the export directory", () => {
      expect(
        getSafeRetrieveDirectoryPath(
          "/tmp/budibase-export",
          "app_123/files/config.json"
        )
      ).toEqual({
        dir: "/tmp/budibase-export/app_123/files",
        path: "/tmp/budibase-export/app_123/files/config.json",
      })
    })

    it("rejects object keys that resolve outside the export directory", () => {
      expect(
        getSafeRetrieveDirectoryPath(
          "/tmp/budibase-export",
          "app_123/files/../../../../etc/passwd"
        )
      ).toBeUndefined()
    })
  })

  describe("upload", () => {
    let body: Buffer
    beforeEach(() => {
      body = Buffer.from(structures.generator.paragraph())
    })

    it("should upload with application/javascript for .js files", async () => {
      await upload({
        bucket: "test-bucket",
        filename: "budibase-client.js",
        body,
      })

      expect(mockUpload).toHaveBeenCalledWith({
        client: expect.any(Object),
        params: {
          Bucket: "test-bucket",
          Key: "budibase-client.js",
          Body: body,
          ContentType: "application/javascript",
        },
      })
    })

    it("should upload with application/json for .json files", async () => {
      await upload({
        bucket: "test-bucket",
        filename: "manifest.json",
        body,
      })

      expect(mockUpload).toHaveBeenCalledWith({
        client: expect.any(Object),
        params: {
          Bucket: "test-bucket",
          Key: "manifest.json",
          Body: body,
          ContentType: "application/json",
        },
      })
    })

    it("should upload with image for .svg files", async () => {
      await upload({
        bucket: "test-bucket",
        filename: "icon.svg",
        body,
      })

      expect(mockUpload).toHaveBeenCalledWith({
        client: expect.any(Object),
        params: {
          Bucket: "test-bucket",
          Key: "icon.svg",
          Body: body,
          ContentType: "image/svg+xml",
        },
      })
    })

    it("should not override explicit ContentType", async () => {
      await upload({
        bucket: "test-bucket",
        filename: "manifest.json",
        body,
        type: "application/custom",
      })

      expect(mockUpload).toHaveBeenCalledWith({
        client: expect.any(Object),
        params: {
          Bucket: "test-bucket",
          Key: "manifest.json",
          Body: body,
          ContentType: "application/custom",
        },
      })
    })

    it("should not add ContentType for unsupported extensions", async () => {
      await upload({
        bucket: "test-bucket",
        filename: "file.unknown",
        body,
      })

      expect(mockUpload).toHaveBeenCalledWith({
        client: expect.any(Object),
        params: {
          Bucket: "test-bucket",
          Key: "file.unknown",
          Body: body,
          ContentType: undefined,
        },
      })
    })

    it("should handle nested file paths correctly", async () => {
      await upload({
        bucket: "test-bucket",
        filename: "app_123/_dependencies/config.json",
        body,
      })

      expect(mockUpload).toHaveBeenCalledWith({
        client: expect.any(Object),
        params: {
          Bucket: "test-bucket",
          Key: "app_123/_dependencies/config.json",
          Body: body,
          ContentType: "application/json",
        },
      })
    })

    it("should handle files with multiple dots", async () => {
      await upload({
        bucket: "test-bucket",
        filename: "config.backup.json",
        body,
      })

      expect(mockUpload).toHaveBeenCalledWith({
        client: expect.any(Object),
        params: {
          Bucket: "test-bucket",
          Key: "config.backup.json",
          Body: body,
          ContentType: "application/json",
        },
      })
    })
  })

  describe("streamUpload", () => {
    const mockStream = new PassThrough()

    it("should upload with application/javascript for .js files", async () => {
      await streamUpload({
        bucket: "test-bucket",
        filename: "budibase-client.js",
        stream: mockStream,
      })

      expect(mockUpload).toHaveBeenCalledWith({
        client: expect.any(Object),
        params: {
          Bucket: "test-bucket",
          Key: "budibase-client.js",
          Body: mockStream,
          ContentType: "application/javascript",
        },
      })
    })

    it("should upload with application/json for .json files", async () => {
      await streamUpload({
        bucket: "test-bucket",
        filename: "manifest.json",
        stream: mockStream,
      })

      expect(mockUpload).toHaveBeenCalledWith({
        client: expect.any(Object),
        params: {
          Bucket: "test-bucket",
          Key: "manifest.json",
          Body: mockStream,
          ContentType: "application/json",
        },
      })
    })

    it("should upload with image for .svg files", async () => {
      await streamUpload({
        bucket: "test-bucket",
        filename: "icon.svg",
        stream: mockStream,
      })

      expect(mockUpload).toHaveBeenCalledWith({
        client: expect.any(Object),
        params: {
          Bucket: "test-bucket",
          Key: "icon.svg",
          Body: mockStream,
          ContentType: "image/svg+xml",
        },
      })
    })

    it("should not override explicit ContentType in extra params", async () => {
      await streamUpload({
        bucket: "test-bucket",
        filename: "manifest.json",
        stream: mockStream,
        extra: {
          ContentType: "application/custom",
        },
      })

      expect(mockUpload).toHaveBeenCalledWith({
        client: expect.any(Object),
        params: {
          Bucket: "test-bucket",
          Key: "manifest.json",
          Body: mockStream,
          ContentType: "application/custom",
        },
      })
    })

    it("should preserve other extra params while adding ContentType", async () => {
      await streamUpload({
        bucket: "test-bucket",
        filename: "data.json",
        stream: mockStream,
        extra: {
          CacheControl: "max-age=3600",
          Metadata: {
            customKey: "customValue",
          },
        },
      })

      expect(mockUpload).toHaveBeenCalledWith({
        client: expect.any(Object),
        params: {
          Bucket: "test-bucket",
          Key: "data.json",
          Body: mockStream,
          ContentType: "application/json",
          CacheControl: "max-age=3600",
          Metadata: {
            customKey: "customValue",
          },
        },
      })
    })

    it("should not add ContentType for unsupported extensions", async () => {
      await streamUpload({
        bucket: "test-bucket",
        filename: "file.unknown",
        stream: mockStream,
      })

      expect(mockUpload).toHaveBeenCalledWith({
        client: expect.any(Object),
        params: {
          Bucket: "test-bucket",
          Key: "file.unknown",
          Body: mockStream,
          ContentType: undefined,
        },
      })
    })

    it("should handle nested file paths correctly", async () => {
      await streamUpload({
        bucket: "test-bucket",
        filename: "app_123/_dependencies/config.json",
        stream: mockStream,
      })

      expect(mockUpload).toHaveBeenCalledWith({
        client: expect.any(Object),
        params: {
          Bucket: "test-bucket",
          Key: "app_123/_dependencies/config.json",
          Body: mockStream,
          ContentType: "application/json",
        },
      })
    })

    it("should handle files with multiple dots", async () => {
      await streamUpload({
        bucket: "test-bucket",
        filename: "config.backup.json",
        stream: mockStream,
      })

      expect(mockUpload).toHaveBeenCalledWith({
        client: expect.any(Object),
        params: {
          Bucket: "test-bucket",
          Key: "config.backup.json",
          Body: mockStream,
          ContentType: "application/json",
        },
      })
    })
  })

  describe("streamUploadMany", () => {
    it("should upload each file with inferred content type", async () => {
      const jsStream = new PassThrough()
      const jsonStream = new PassThrough()

      await streamUploadMany({
        bucket: "test-bucket",
        files: [
          { filename: "app_123/budibase-client.js", stream: jsStream },
          { filename: "app_123/manifest.json", stream: jsonStream },
        ],
      })

      expect(mockUpload).toHaveBeenCalledTimes(2)
      expect(mockUpload.mock.calls).toEqual([
        [
          expect.objectContaining({
            client: expect.any(Object),
            params: {
              Bucket: "test-bucket",
              Key: "app_123/budibase-client.js",
              Body: jsStream,
              ContentType: "application/javascript",
            },
          }),
        ],
        [
          expect.objectContaining({
            client: expect.any(Object),
            params: {
              Bucket: "test-bucket",
              Key: "app_123/manifest.json",
              Body: jsonStream,
              ContentType: "application/json",
            },
          }),
        ],
      ])
    })

    it("should preserve extra parameters when provided", async () => {
      const stream = new PassThrough()

      await streamUploadMany({
        bucket: "test-bucket",
        files: [
          {
            filename: "app_123/chunks/chunk.js",
            stream,
            extra: {
              CacheControl: "max-age=3600",
            },
          },
        ],
      })

      expect(mockUpload).toHaveBeenCalledWith({
        client: expect.any(Object),
        params: {
          Bucket: "test-bucket",
          Key: "app_123/chunks/chunk.js",
          Body: stream,
          ContentType: "application/javascript",
          CacheControl: "max-age=3600",
        },
      })
    })
  })

  describe("safe outbound fetch usage", () => {
    it("uses fetchWithBlacklist in downloadTarballDirect", async () => {
      fetchWithBlacklistMock.mockRejectedValue(
        new Error("URL is blocked or could not be resolved safely.")
      )

      await expect(
        downloadTarballDirect("http://169.254.169.254/metadata/v1/", "tmp")
      ).rejects.toThrow("URL is blocked or could not be resolved safely.")

      expect(fetchWithBlacklistMock).toHaveBeenCalledWith(
        "http://169.254.169.254/metadata/v1/",
        { headers: {} },
        { followRedirects: true }
      )
    })

    it("uses fetchWithBlacklist in downloadTarball", async () => {
      fetchWithBlacklistMock.mockRejectedValue(
        new Error("URL is blocked or could not be resolved safely.")
      )

      await expect(
        downloadTarball("http://169.254.169.254/metadata/v1/", "bucket", "tmp")
      ).rejects.toThrow("URL is blocked or could not be resolved safely.")

      expect(fetchWithBlacklistMock).toHaveBeenCalledWith(
        "http://169.254.169.254/metadata/v1/"
      )
    })
  })
})
