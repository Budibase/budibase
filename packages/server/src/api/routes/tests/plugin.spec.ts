jest.mock("@budibase/backend-core", () => {
  const core = jest.requireActual("@budibase/backend-core")
  return {
    ...core,
    objectStore: {
      ...core.objectStore,
      upload: jest.fn(),
      uploadDirectory: jest.fn().mockImplementation(() => {
        return [{ name: "plugin.min.js" }]
      }),
      deleteFolder: jest.fn().mockImplementation(),
    },
  }
})

// The real sockets aren't created in tests, so only the client socket's emit
// is needed
const mockClientAppSocketEmit = jest.fn()
jest.mock("../../../websockets", () => ({
  initialise: jest.fn(),
  clientAppSocket: {
    emit: (...args: unknown[]) => mockClientAppSocketEmit(...args),
  },
}))

jest.mock("../../controllers/plugin/github", () => {
  const actual = jest.requireActual("../../controllers/plugin/github")
  return {
    ...actual,
    githubUpload: jest.fn(actual.githubUpload),
  }
})

import dns from "node:dns"
import fs from "fs"
import os from "os"
import path from "path"
import { events, objectStore, tenancy, withEnv } from "@budibase/backend-core"
import { Plugin, PluginSource, PluginType } from "@budibase/types"
import nock from "nock"
import * as tar from "tar"
import * as setup from "./utilities"
import * as github from "../../controllers/plugin/github"
import { budibaseTempDir } from "../../../utilities/budibaseDir"

const mockUploadDirectory = objectStore.uploadDirectory as jest.Mock
const mockDeleteFolder = objectStore.deleteFolder as jest.Mock
const getTempDirsWithPrefix = (prefix: string) =>
  fs
    .readdirSync(budibaseTempDir())
    .filter(dir => dir.startsWith(prefix))
    .sort()

const createDatasourcePluginTarball = async (opts: {
  pluginName: string
  js: string
  jsFilename?: string
}) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), `${opts.pluginName}-`))
  const pluginDir = path.join(tempDir, "plugin")
  const tarPath = path.join(tempDir, `${opts.pluginName}.tar.gz`)

  fs.mkdirSync(pluginDir)
  fs.writeFileSync(
    path.join(pluginDir, "package.json"),
    JSON.stringify({
      name: opts.pluginName,
      version: "1.0.0",
      description: "Test datasource plugin",
    })
  )
  fs.writeFileSync(
    path.join(pluginDir, "schema.json"),
    JSON.stringify({
      type: PluginType.DATASOURCE,
      metadata: {},
      hash: `${opts.pluginName}-hash`,
      schema: {
        docs: "https://docs.budibase.com",
        friendlyName: "Test datasource",
        type: "API",
        description: "Performs a basic HTTP call to a URL",
        datasource: {
          url: {
            type: "string",
            required: true,
          },
        },
        query: {
          read: {
            type: "fields",
            fields: {
              queryString: {
                type: "string",
                required: false,
              },
            },
          },
        },
      },
    })
  )
  const jsFilename = opts.jsFilename || "plugin.min.js"
  fs.writeFileSync(path.join(pluginDir, jsFilename), opts.js)

  await tar.create(
    {
      gzip: true,
      file: tarPath,
      cwd: pluginDir,
    },
    ["package.json", "schema.json", jsFilename]
  )

  return {
    tarPath,
    tempDir,
  }
}

interface DnsResolver {
  lookup(
    hostname: string,
    options: dns.LookupAllOptions
  ): Promise<dns.LookupAddress[]>
}

describe("/plugins", () => {
  let request = setup.getRequest()
  let config = setup.getConfig()
  const lookup = dns.promises.lookup
  const lookupSpy = jest.spyOn<DnsResolver, "lookup">(dns.promises, "lookup")

  afterAll(() => {
    lookupSpy.mockRestore()
    setup.afterAll()
  })

  beforeAll(async () => {
    await config.init()
    const hosts = ["api.github.com", "github.com", "registry.npmjs.org"]
    lookupSpy.mockImplementation(async (hostname, options) => {
      if (hosts.includes(hostname)) {
        return [{ address: "203.0.113.10", family: 4 }]
      }
      return lookup(hostname, options)
    })
  })

  beforeEach(() => {
    jest.clearAllMocks()
    nock.cleanAll()
  })

  it.each([
    {
      role: "a scoped Creator",
      builder: () => ({ creator: true, apps: [config.getProdWorkspaceId()] }),
    },
    {
      role: "a grandfathered Creator",
      builder: () => ({ creator: true, allWorkspaces: true }),
    },
  ])("rejects plugin management for $role", async ({ builder }) => {
    const creator = await config.createUser({ builder: builder() })

    await config.withUser(creator, () =>
      request.get("/api/plugin").set(config.defaultHeaders()).expect(403)
    )
  })

  const createPlugin = async (
    pluginType: "default" | "encoded" = "default",
    status?: number,
    uploadFilename?: string
  ) => {
    const fixtureFilename =
      pluginType === "encoded"
        ? "_.-encoded-plugin-1.0.0.tar.gz"
        : "comment-box-1.0.2.tar.gz"

    return request
      .post(`/api/plugin/upload`)
      .attach("file", `src/api/routes/tests/data/${fixtureFilename}`, {
        filename: uploadFilename || undefined,
      })
      .set(config.defaultHeaders())
      .expect("Content-Type", /json/)
      .expect(status ? status : 200)
  }

  const getPlugins = async (status?: number) => {
    return request
      .get(`/api/plugin`)
      .set(config.defaultHeaders())
      .expect("Content-Type", /json/)
      .expect(status ? status : 200)
  }

  describe("upload", () => {
    it("should be able to upload a plugin", async () => {
      let res = await createPlugin()
      expect(res.body).toBeDefined()
      expect(res.body.plugins).toBeDefined()
      expect(res.body.plugins[0]._id).toEqual("plg_comment-box")
      expect(events.plugin.imported).toHaveBeenCalledTimes(1)
    })

    it("should not be able to create a plugin if there is an error", async () => {
      mockUploadDirectory.mockImplementationOnce(() => {
        throw new Error()
      })
      let res = await createPlugin(undefined, 400)
      expect(res.body.message).toEqual("Failed to import plugin: Error")
      expect(events.plugin.imported).toHaveBeenCalledTimes(0)
    })

    it("should ignore traversal sequences in uploaded filenames", async () => {
      const res = await createPlugin(
        "default",
        undefined,
        "../../../etc/cron.d/plugin.tar.gz"
      )

      expect(res.body.plugins[0]._id).toEqual("plg_comment-box")
      expect(events.plugin.imported).toHaveBeenCalledTimes(1)
    })

    it("should clean up temp directories when upload extraction fails", async () => {
      const invalidTarballPath = path.join(
        os.tmpdir(),
        `invalid-plugin-${Date.now()}.tar.gz`
      )
      const uploadId = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
      const uploadFilename = `broken-plugin-${uploadId}.tar.gz`
      const tempDirPrefix = `${uploadFilename.replace(".tar.gz", "")}-`
      fs.writeFileSync(invalidTarballPath, "not a tarball")

      try {
        await request
          .post("/api/plugin/upload")
          .attach("file", invalidTarballPath, {
            filename: uploadFilename,
          })
          .set(config.defaultHeaders())
          .expect("Content-Type", /json/)
          .expect(400)

        expect(getTempDirsWithPrefix(tempDirPrefix)).toEqual([])
      } finally {
        fs.unlinkSync(invalidTarballPath)
      }
    })

    it("should upload a datasource plugin without executing top-level JS", async () => {
      const pluginId = "plg_throwing-datasource"
      const { tarPath, tempDir } = await createDatasourcePluginTarball({
        pluginName: "throwing-datasource",
        js: 'throw new Error("executed during upload")\nmodule.exports = {}\n',
      })

      try {
        const res = await request
          .post("/api/plugin/upload")
          .attach("file", tarPath)
          .set(config.defaultHeaders())
          .expect("Content-Type", /json/)
          .expect(200)

        expect(res.body.plugins[0]._id).toEqual(pluginId)
        expect(events.plugin.imported).toHaveBeenCalledTimes(1)
      } finally {
        await config.doInTenant(async () => {
          const db = tenancy.getGlobalDB()
          const existing = await db.tryGet<Plugin>(pluginId)
          if (existing) {
            await db.remove(existing)
          }
        })
        fs.rmSync(tempDir, { recursive: true, force: true })
      }
    })

    it("should upload a datasource plugin with valid CommonJS top-level return", async () => {
      const pluginId = "plg_returning-datasource"
      const { tarPath, tempDir } = await createDatasourcePluginTarball({
        pluginName: "returning-datasource",
        js: "module.exports = {}\nreturn\n",
      })

      try {
        const res = await request
          .post("/api/plugin/upload")
          .attach("file", tarPath)
          .set(config.defaultHeaders())
          .expect("Content-Type", /json/)
          .expect(200)

        expect(res.body.plugins[0]._id).toEqual(pluginId)
        expect(events.plugin.imported).toHaveBeenCalledTimes(1)
      } finally {
        await config.doInTenant(async () => {
          const db = tenancy.getGlobalDB()
          const existing = await db.tryGet<Plugin>(pluginId)
          if (existing) {
            await db.remove(existing)
          }
        })
        fs.rmSync(tempDir, { recursive: true, force: true })
      }
    })

    it("should reject a datasource plugin with invalid JS syntax", async () => {
      const { tarPath, tempDir } = await createDatasourcePluginTarball({
        pluginName: "invalid-datasource",
        js: "module.exports = {\n",
      })

      try {
        const res = await request
          .post("/api/plugin/upload")
          .attach("file", tarPath)
          .set(config.defaultHeaders())
          .expect("Content-Type", /json/)
          .expect(400)

        expect(res.body.message).toContain(
          "Failed to import plugin: JS invalid:"
        )
        expect(events.plugin.imported).toHaveBeenCalledTimes(0)
      } finally {
        fs.rmSync(tempDir, { recursive: true, force: true })
      }
    })

    it("should reject a datasource plugin without plugin.min.js", async () => {
      mockUploadDirectory.mockResolvedValueOnce([{ name: "a.js" }])
      const { tarPath, tempDir } = await createDatasourcePluginTarball({
        pluginName: "incorrect-entrypoint-datasource",
        js: "module.exports = {}\n",
        jsFilename: "a.js",
      })

      try {
        const res = await request
          .post("/api/plugin/upload")
          .attach("file", tarPath)
          .set(config.defaultHeaders())
          .expect("Content-Type", /json/)
          .expect(400)

        expect(res.body.message).toContain(
          "Failed to import plugin: Plugin missing plugin.min.js file."
        )
      } finally {
        fs.rmSync(tempDir, { recursive: true, force: true })
      }
    })
  })

  describe("fetch", () => {
    it("should be able to fetch plugins", async () => {
      await createPlugin()
      const res = await getPlugins()
      expect(res.body).toBeDefined()
      expect(res.body[0]._id).toEqual("plg_comment-box")
    })
  })

  describe("destroy", () => {
    it("should be able to delete a plugin", async () => {
      await createPlugin()
      const res = await request
        .delete(`/api/plugin/plg_comment-box`)
        .set(config.defaultHeaders())
        .expect("Content-Type", /json/)
        .expect(200)
      expect(res.body).toBeDefined()
      expect(res.body.message).toEqual("Plugin plg_comment-box deleted.")

      const plugins = await getPlugins()
      expect(plugins.body).toBeDefined()
      expect(plugins.body.length).toEqual(0)
      expect(events.plugin.deleted).toHaveBeenCalledTimes(1)
    })

    it("tells open builders that the plugin was deleted", async () => {
      await createPlugin()

      await request
        .delete(`/api/plugin/plg_comment-box`)
        .set(config.defaultHeaders())
        .expect(200)

      expect(mockClientAppSocketEmit).toHaveBeenCalledWith("plugin-delete", {
        pluginId: "plg_comment-box",
      })
    })

    it("should handle URL encoded plugin IDs with special characters", async () => {
      await createPlugin("encoded")
      const encodedPluginId = encodeURIComponent("plg__.-encoded-plugin")

      const res = await request
        .delete(`/api/plugin/${encodedPluginId}`)
        .set(config.defaultHeaders())
        .expect("Content-Type", /json/)
        .expect(200)

      expect(res.body.message).toEqual("Plugin plg__.-encoded-plugin deleted.")
    })

    it("should handle an error deleting a plugin", async () => {
      mockDeleteFolder.mockImplementationOnce(() => {
        throw new Error()
      })

      await createPlugin()
      const res = await request
        .delete(`/api/plugin/plg_comment-box`)
        .set(config.defaultHeaders())
        .expect("Content-Type", /json/)
        .expect(400)

      expect(res.body.message).toEqual("Failed to delete plugin: Error")
      expect(events.plugin.deleted).toHaveBeenCalledTimes(0)
      expect(mockClientAppSocketEmit).not.toHaveBeenCalledWith(
        "plugin-delete",
        expect.anything()
      )
      const plugins = await getPlugins()
      expect(plugins.body).toBeDefined()
      expect(plugins.body.length).toEqual(1)
    })
  })

  describe("github", () => {
    beforeEach(async () => {
      nock("https://api.github.com")
        .get("/repos/my-repo/budibase-comment-box")
        .reply(200, {
          name: "budibase-comment-box",
          releases_url:
            "https://api.github.com/repos/my-repo/budibase-comment-box{/id}",
        })
        .get("/repos/my-repo/budibase-comment-box/latest")
        .reply(200, {
          assets: [
            {
              content_type: "application/gzip",
              browser_download_url:
                "https://github.com/my-repo/budibase-comment-box/releases/download/v1.0.2/comment-box-1.0.2.tar.gz",
            },
          ],
        })

      nock("https://github.com")
        .get(
          "/my-repo/budibase-comment-box/releases/download/v1.0.2/comment-box-1.0.2.tar.gz"
        )
        .replyWithFile(
          200,
          "src/api/routes/tests/data/comment-box-1.0.2.tar.gz"
        )
    })

    it("should be able to create a plugin from github", async () => {
      const { plugin } = await config.api.plugin.create({
        source: PluginSource.GITHUB,
        url: "https://github.com/my-repo/budibase-comment-box.git",
        githubToken: "token",
      })
      expect(plugin._id).toEqual("plg_comment-box")
    })

    it("should fail if the url is not from github", async () => {
      await config.api.plugin.create(
        {
          source: PluginSource.GITHUB,
          url: "https://notgithub.com/my-repo/budibase-comment-box",
          githubToken: "token",
        },
        {
          status: 400,
          body: {
            message:
              "Failed to import plugin: The plugin origin must be from Github",
          },
        }
      )
    })
  })
  describe("npm", () => {
    it("should be able to create a plugin from npm", async () => {
      nock("https://registry.npmjs.org")
        .get("/budibase-component")
        .reply(200, {
          name: "budibase-component",
          "dist-tags": {
            latest: "1.0.0",
          },
          versions: {
            "1.0.0": {
              dist: {
                tarball:
                  "https://registry.npmjs.org/budibase-component/-/budibase-component-1.0.1.tgz",
              },
            },
          },
        })
        .get("/budibase-component/-/budibase-component-1.0.1.tgz")
        .replyWithFile(
          200,
          "src/api/routes/tests/data/budibase-component-1.0.1.tgz"
        )

      const { plugin } = await config.api.plugin.create({
        source: PluginSource.NPM,
        url: "https://www.npmjs.com/package/budibase-component",
      })
      expect(plugin._id).toEqual("plg_budibase-component")
      expect(events.plugin.imported).toHaveBeenCalled()
    })

    it("should clean up temp directories after a successful npm import", async () => {
      const packageName = `budibase-component-cleanup-${Date.now()}-${Math.random()
        .toString(36)
        .slice(2, 10)}`
      const tempDirPrefix = `${packageName}-`

      nock("https://registry.npmjs.org")
        .get(`/${packageName}`)
        .reply(200, {
          name: packageName,
          "dist-tags": {
            latest: "1.0.0",
          },
          versions: {
            "1.0.0": {
              dist: {
                tarball: `https://registry.npmjs.org/${packageName}/-/${packageName}-1.0.1.tgz`,
              },
            },
          },
        })
        .get(`/${packageName}/-/${packageName}-1.0.1.tgz`)
        .replyWithFile(
          200,
          "src/api/routes/tests/data/budibase-component-1.0.1.tgz"
        )

      await config.api.plugin.create({
        source: PluginSource.NPM,
        url: `https://www.npmjs.com/package/${packageName}`,
      })

      expect(getTempDirsWithPrefix(tempDirPrefix)).toEqual([])
    })
  })

  describe("url", () => {
    it("should be able to create a plugin from a URL", async () => {
      await withEnv(
        {
          // Set blacklist to empty to allow the request to go through, since the url is mocked in this test we don't want to perform DNS lookups.
          BLACKLIST_IPS: "",
        },
        async () => {
          nock("https://8.8.8.8")
            .get("/comment-box/comment-box-1.0.2.tar.gz")
            .replyWithFile(
              200,
              "src/api/routes/tests/data/comment-box-1.0.2.tar.gz"
            )

          const { plugin } = await config.api.plugin.create({
            source: PluginSource.URL,
            url: "https://8.8.8.8/comment-box/comment-box-1.0.2.tar.gz",
          })
          expect(plugin._id).toEqual("plg_comment-box")
          expect(events.plugin.imported).toHaveBeenCalledTimes(1)
          expect(mockClientAppSocketEmit).toHaveBeenCalledWith(
            "plugin-update",
            expect.objectContaining({ name: "comment-box" })
          )
        }
      )
    })
  })

  describe("updates", () => {
    const repo = "budibase/auto-update-test"
    const pluginName = "auto-update-test"
    const pluginId = `plg_${pluginName}`
    const githubUploadMock = github.githubUpload as jest.Mock

    beforeEach(async () => {
      githubUploadMock.mockImplementation(async () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plugin-update-"))
        return {
          metadata: {
            package: {
              name: pluginName,
              version: "1.1.0",
              description: "Updated plugin",
            },
            schema: {
              type: PluginType.COMPONENT,
              metadata: { svelteMajor: 5 },
              hash: "hash-1-1-0",
            },
          },
          directory: dir,
          cleanupDirectory: dir,
        }
      })

      await config.doInTenant(async () => {
        const db = tenancy.getGlobalDB()
        await db.put({
          _id: pluginId,
          description: "A test plugin",
          name: pluginName,
          version: "1.0.0",
          source: PluginSource.GITHUB,
          package: {
            name: pluginName,
            version: "1.0.0",
            description: "Test plugin",
          },
          hash: "hash-1-0-0",
          schema: {
            type: PluginType.COMPONENT,
          },
          origin: {
            source: "github",
            url: `https://github.com/${repo}`,
            repo,
          },
        })
      })
    })

    afterEach(async () => {
      githubUploadMock.mockReset()
      await config.doInTenant(async () => {
        const db = tenancy.getGlobalDB()
        try {
          const existing = await db.get(pluginId)
          await db.remove(existing)
        } catch (_) {
          // ignore
        }
      })
    })

    it("should list available updates", async () => {
      nock("https://api.github.com")
        .get(`/repos/${repo}/releases/latest`)
        .reply(
          200,
          {
            tag_name: "v1.1.0",
            html_url: `https://github.com/${repo}/releases/tag/v1.1.0`,
            published_at: "2024-01-01T00:00:00Z",
            body: "Changelog",
            assets: [
              {
                content_type: "application/gzip",
                browser_download_url: `https://github.com/${repo}/releases/download/v1.1.0/${pluginName}-1.1.0.tar.gz`,
              },
            ],
          },
          { ETag: '"etag-1"' }
        )

      const res = await request
        .get(`/api/plugin/updates`)
        .set(config.defaultHeaders())
        .expect("Content-Type", /json/)
        .expect(200)

      expect(res.body.updates).toBeDefined()
      expect(res.body.updates.length).toEqual(1)
      expect(res.body.updates[0].pluginId).toEqual(pluginId)
      expect(res.body.updates[0].latestVersion).toEqual("1.1.0")
      expect(githubUploadMock).toHaveBeenCalled()
    })

    it("should apply updates", async () => {
      nock("https://api.github.com")
        .get(`/repos/${repo}/releases/latest`)
        .reply(
          200,
          {
            tag_name: "v1.1.0",
            html_url: `https://github.com/${repo}/releases/tag/v1.1.0`,
            published_at: "2024-01-01T00:00:00Z",
            body: "Changelog",
            assets: [
              {
                content_type: "application/gzip",
                browser_download_url: `https://github.com/${repo}/releases/download/v1.1.0/${pluginName}-1.1.0.tar.gz`,
              },
            ],
          },
          { ETag: '"etag-apply"' }
        )

      const res = await request
        .post(`/api/plugin/updates`)
        .set(config.defaultHeaders())
        .send({ pluginIds: [pluginId] })
        .expect("Content-Type", /json/)
        .expect(200)

      expect(res.body.updated.length).toEqual(1)
      expect(res.body.updated[0].updatedVersion).toEqual("1.1.0")
      expect(res.body.failed.length).toEqual(0)
      expect(githubUploadMock).toHaveBeenCalled()

      await config.doInTenant(async () => {
        const db = tenancy.getGlobalDB()
        const updatedPlugin = await db.tryGet<Plugin>(pluginId)
        expect(updatedPlugin?.version).toEqual("1.1.0")
        expect(updatedPlugin?.origin?.latestKnownVersion).toEqual("1.1.0")
      })
    })
  })
})
