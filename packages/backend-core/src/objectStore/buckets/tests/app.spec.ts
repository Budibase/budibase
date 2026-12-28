import { getSignedUrl } from "@aws-sdk/s3-request-presigner"
import { structures } from "../../../../tests"
import { testEnv } from "../../../../tests/extra"
import * as context from "../../../context"
import env from "../../../environment"
import * as app from "../app"

describe("app", () => {
  beforeEach(() => {
    testEnv.nodeJest()
  })

  function baseCheck(url: string, tenantId?: string) {
    let expectedUrl = "/api/assets/app_123/client?version=2.0.0"
    if (tenantId) {
      expectedUrl += `&tenantId=${tenantId}`
    }
    expect(url).toBe(expectedUrl)
  }

  describe("PWA icon ownership", () => {
    it.each([
      "app_other/pwa/icon.png",
      "app_123/attachments/private.png",
      "app_123/ai/knowledge-bases/private.png",
      "app_123/pwa/active.html",
      "app_123/pwa/../attachments/private.png",
    ])("rejects %s", src => {
      expect(
        app.getPWAIconSource({ src, workspaceId: "app_123" })
      ).toBeUndefined()
    })

    it.each(["png", "webp"])(
      "accepts a %s icon in the current workspace",
      extension => {
        const src = `app_123/pwa/icon.${extension}`
        expect(
          app.getPWAIconSource({
            src,
            workspaceId: "app_123",
          })
        ).toBe(src)
      }
    )

    it("normalizes an icon from the current development workspace", () => {
      expect(
        app.getPWAIconSource({
          src: "app_dev_123/pwa/icon.png",
          workspaceId: "app_123",
        })
      ).toBe("app_123/pwa/icon.png")
    })

    it.each([
      { provider: "MinIO", configure: testEnv.withMinio },
      { provider: "S3", configure: testEnv.withS3 },
      { provider: "CloudFront", configure: testEnv.withCloudfront },
    ])(
      "normalizes a $provider URL back to its icon key",
      async ({ configure }) => {
        configure()
        const key = "app_123/pwa/icon.webp"
        const src = await app.getAppFileUrl(key)
        expect(app.getPWAIconSource({ src, workspaceId: "app_123" })).toBe(key)
      }
    )

    it.each([
      `http://other.example.com/${env.APPS_BUCKET_NAME}/app_123/pwa/icon.png`,
      "http://s3.example.com/backups/app_123/pwa/icon.png",
      `http://s3.example.com/${env.APPS_BUCKET_NAME}/app_other/pwa/icon.png`,
      `http://s3.example.com/${env.APPS_BUCKET_NAME}/app_123/pwa/%2E%2E/attachments/icon.png`,
      `http://s3.example.com/${env.APPS_BUCKET_NAME}/app_123/pwa/%invalid.png`,
    ])("rejects an invalid S3 source %s", src => {
      testEnv.withS3()
      expect(
        app.getPWAIconSource({ src, workspaceId: "app_123" })
      ).toBeUndefined()
    })

    it("rejects a CloudFront URL for another workspace", async () => {
      testEnv.withCloudfront()
      const src = await app.getAppFileUrl("app_other/pwa/icon.png")
      expect(
        app.getPWAIconSource({ src, workspaceId: "app_123" })
      ).toBeUndefined()
    })

    it("keeps available icons when one signing operation fails", async () => {
      testEnv.withMinio()
      jest
        .mocked(getSignedUrl)
        .mockRejectedValueOnce(new Error("Signing failed"))
      const icon = {
        src: "app_123/pwa/icon.png",
        sizes: "192x192",
        type: "image/png",
      }
      const images = await app.enrichPWAImages({
        images: [{ ...icon, src: "app_123/pwa/failed.png" }, icon],
        workspaceId: "app_123",
      })
      expect(images).toEqual([
        { ...icon, src: `/files/signed/${env.APPS_BUCKET_NAME}/${icon.src}` },
      ])
    })

    it("omits legacy foreign icons before signing", async () => {
      const icons = await app.enrichPWAImages({
        images: [
          {
            src: "app_other/attachments/private.png",
            sizes: "192x192",
            type: "image/png",
          },
        ],
        workspaceId: "app_123",
      })
      expect(icons).toEqual([])
    })
  })

  describe("clientLibraryUrl", () => {
    async function getClientUrl() {
      return await app.clientLibraryUrl("app_123", "2.0.0")
    }

    describe("single tenant", () => {
      beforeAll(() => {
        testEnv.singleTenant()
      })

      it("gets url in dev", async () => {
        testEnv.nodeDev()
        const url = await getClientUrl()
        baseCheck(url)
      })

      it("gets url with custom S3", async () => {
        testEnv.withS3()
        const url = await getClientUrl()
        baseCheck(url)
      })

      it("gets url with cloudfront + s3", async () => {
        testEnv.withCloudfront()
        const url = await getClientUrl()
        baseCheck(url)
      })
    })

    describe("multi tenant", () => {
      const tenantId = structures.tenant.id()

      beforeAll(() => {
        testEnv.multiTenant()
      })

      it("gets url in dev", async () => {
        testEnv.nodeDev()
        await context.doInTenant(tenantId, async () => {
          const url = await getClientUrl()
          baseCheck(url, tenantId)
        })
      })

      it("gets url with embedded minio", async () => {
        await context.doInTenant(tenantId, async () => {
          testEnv.withMinio()
          const url = await getClientUrl()
          baseCheck(url, tenantId)
        })
      })

      it("gets url with custom S3", async () => {
        await context.doInTenant(tenantId, async () => {
          testEnv.withS3()
          const url = await getClientUrl()
          baseCheck(url, tenantId)
        })
      })

      it("gets url with cloudfront + s3", async () => {
        await context.doInTenant(tenantId, async () => {
          testEnv.withCloudfront()
          const url = await getClientUrl()
          baseCheck(url, tenantId)
        })
      })
    })
  })

  describe("getAppFileUrl", () => {
    function getAppFileUrl() {
      return app.getAppFileUrl("app_123/attachments/image.jpeg")
    }

    describe("single tenant", () => {
      beforeAll(() => {
        testEnv.multiTenant()
      })

      it("gets url with embedded minio", async () => {
        testEnv.withMinio()
        const url = await getAppFileUrl()
        expect(url).toBe(
          "/files/signed/prod-budi-app-assets/app_123/attachments/image.jpeg"
        )
      })

      it("gets url with custom S3", async () => {
        testEnv.withS3()
        const url = await getAppFileUrl()
        expect(url).toBe(
          "http://s3.example.com/prod-budi-app-assets/app_123/attachments/image.jpeg"
        )
      })

      it("gets url with cloudfront + s3", async () => {
        testEnv.withCloudfront()
        const url = await getAppFileUrl()
        // omit rest of signed params
        expect(
          url.includes("http://cf.example.com/app_123/attachments/image.jpeg?")
        ).toBe(true)
      })
    })

    describe("multi tenant", () => {
      beforeAll(() => {
        testEnv.multiTenant()
      })

      it("gets url with embedded minio", async () => {
        testEnv.withMinio()
        await testEnv.withTenant(async () => {
          const url = await getAppFileUrl()
          expect(url).toBe(
            "/files/signed/prod-budi-app-assets/app_123/attachments/image.jpeg"
          )
        })
      })

      it("gets url with custom S3", async () => {
        testEnv.withS3()
        await testEnv.withTenant(async () => {
          const url = await getAppFileUrl()
          expect(url).toBe(
            "http://s3.example.com/prod-budi-app-assets/app_123/attachments/image.jpeg"
          )
        })
      })

      it("gets url with cloudfront + s3", async () => {
        testEnv.withCloudfront()
        await testEnv.withTenant(async () => {
          const url = await getAppFileUrl()
          // omit rest of signed params
          expect(
            url.includes(
              "http://cf.example.com/app_123/attachments/image.jpeg?"
            )
          ).toBe(true)
        })
      })
    })
  })
})
