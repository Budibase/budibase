import {
  BadRequestError,
  tarExtraction,
  db as dbCore,
  docIds,
  encryption,
  objectStore,
} from "@budibase/backend-core"
import type { ImportWorkspaceOpts } from "@budibase/pro"
import { utils } from "@budibase/shared-core"
import {
  Automation,
  AutomationTriggerStepId,
  BUDIBASE_AI_PROVIDER_ID,
  CustomAIProviderConfig,
  Database,
  DocumentType,
  FieldType,
  LiteLLMKeyConfig,
  Row,
  RowAttachment,
  RowValue,
  RuntimeDocumentTypes,
  WebhookTriggerInputs,
  type Workspace,
} from "@budibase/types"
import fs from "fs"
import fsp from "fs/promises"
import { join } from "path"
import { v4 as uuid } from "uuid"
import sdk from "../.."
import { ObjectStoreBuckets } from "../../../constants"
import environment from "../../../environment"
import { getAutomationParams } from "../../../db/utils"
import { budibaseTempDir } from "../../../utilities/budibaseDir"
import { downloadTemplate } from "../../../utilities/fileSystem"
import {
  ATTACHMENT_DIRECTORY,
  DB_EXPORT_FILE,
  GLOBAL_DB_EXPORT_FILE,
  IMPORT_PENDING_LITELLM_MODEL_ID,
} from "./constants"

type TemplateType = {
  file?: {
    type?: string
    path: string
    password?: string
  }
  key?: string
}

function rewriteAttachmentUrl(appId: string, attachment: RowAttachment) {
  // URL looks like: /prod-budi-app-assets/appId/attachments/file.csv
  const urlParts = attachment.key?.split("/") || []
  // remove the app ID
  urlParts.shift()
  // add new app ID
  urlParts.unshift(appId)
  const key = urlParts.join("/")
  return {
    ...attachment,
    key,
    url: "", // calculated on retrieval using key
  }
}

export async function updateAttachmentColumns(prodAppId: string, db: Database) {
  // iterate through attachment documents and update them
  const tables = await sdk.tables.getAllInternalTables(db)
  let updatedRows: Row[] = []
  for (let table of tables) {
    const { rows, columns } = await sdk.rows.getRowsWithAttachments(
      db.name,
      table
    )
    updatedRows = updatedRows.concat(
      rows.map(row => {
        for (let column of columns) {
          const columnType = table.schema[column].type
          if (
            columnType === FieldType.ATTACHMENTS &&
            Array.isArray(row[column])
          ) {
            row[column] = row[column].map((attachment: RowAttachment) =>
              rewriteAttachmentUrl(prodAppId, attachment)
            )
          } else if (
            (columnType === FieldType.ATTACHMENT_SINGLE ||
              columnType === FieldType.SIGNATURE_SINGLE) &&
            row[column]
          ) {
            row[column] = rewriteAttachmentUrl(prodAppId, row[column])
          }
        }
        return row
      })
    )
  }
  // write back the updated attachments
  await db.bulkDocs(updatedRows)
}

async function updateAutomations(prodAppId: string, db: Database) {
  const automations = (
    await db.allDocs(
      getAutomationParams(null, {
        include_docs: true,
      })
    )
  ).rows.map(row => row.doc) as Automation[]
  const devId = dbCore.getDevWorkspaceID(prodAppId)
  let toSave: Automation[] = []
  for (let automation of automations) {
    const oldDevAppId = automation.appId,
      oldProdAppId = dbCore.getProdWorkspaceID(automation.appId)
    if (
      automation.definition.trigger?.stepId === AutomationTriggerStepId.WEBHOOK
    ) {
      const old = automation.definition.trigger.inputs as WebhookTriggerInputs
      automation.definition.trigger.inputs = {
        schemaUrl: old.schemaUrl.replace(oldDevAppId, devId),
        triggerUrl: old.triggerUrl.replace(oldProdAppId, prodAppId),
      }
    }
    automation.appId = devId
    toSave.push(automation)
  }
  await db.bulkDocs(toSave)
}

/**
 * This function manages temporary template files which are stored by Koa.
 * @param template The template object retrieved from the Koa context object.
 * @returns Returns a fs read stream which can be loaded into the database.
 */
async function getTemplateStream(template: TemplateType) {
  if (template.file && template.file.type !== "text/plain") {
    throw new Error("Cannot import a non-text based file.")
  }
  if (template.file) {
    return fs.createReadStream(template.file.path)
  } else if (template.key) {
    const [type, name] = template.key.split("/")
    const tmpPath = await downloadTemplate(type, name)
    return fs.createReadStream(join(tmpPath, name, "db", "dump.txt"))
  } else {
    throw new Error("Either file or key is required.")
  }
}

export async function untarFile(file: { path: string }) {
  const tmpPath = join(budibaseTempDir(), uuid())
  await fsp.mkdir(tmpPath)
  // extract the tarball
  await tarExtraction.extract({ file: file.path, cwd: tmpPath })
  return tmpPath
}

export async function decryptFiles(
  path: string,
  password: string,
  { maxOutputBytes = Infinity }: { maxOutputBytes?: number } = {}
) {
  try {
    const processDirectory = async (dirPath: string) => {
      for (let file of await fsp.readdir(dirPath)) {
        const inputPath = join(dirPath, file)
        if (!inputPath.endsWith(ATTACHMENT_DIRECTORY)) {
          const stats = await fsp.lstat(inputPath)
          if (stats.isFile() && inputPath.endsWith(".enc")) {
            const outputPath = inputPath.replace(/\.enc$/, "")
            await encryption.decryptFile(inputPath, outputPath, password, {
              maxOutputBytes,
            })
            maxOutputBytes -= (await fsp.stat(outputPath)).size
            await fsp.rm(inputPath)
          } else if (stats.isDirectory()) {
            await processDirectory(inputPath)
          }
        }
      }
    }

    await processDirectory(path)
  } catch (err) {
    if (
      err &&
      typeof err === "object" &&
      "code" in err &&
      err.code === "Z_DATA_ERROR"
    ) {
      throw new BadRequestError(
        "Workspace could not be decrypted. Check your password and try again."
      )
    }
    throw err
  }
}

export function getGlobalDBFile(tmpPath: string) {
  return fs.readFileSync(join(tmpPath, GLOBAL_DB_EXPORT_FILE), "utf8")
}

export function getListOfAppsInMulti(tmpPath: string) {
  return fs.readdirSync(tmpPath).filter(dir => dir !== GLOBAL_DB_EXPORT_FILE)
}

export interface ImportAppOpts extends ImportWorkspaceOpts {
  preserveClientAssets?: (version: string) => boolean
}

async function sanitizeLiteLLMImportData(db: Database) {
  console.log("Starting LiteLLM import sanitization", {
    dbName: db.name,
  })
  const keyDocId = docIds.getLiteLLMKeyID()
  const keyDoc = await db.tryGet<LiteLLMKeyConfig>(keyDocId)
  if (keyDoc) {
    await db.remove(keyDoc)
    console.log("Removed LiteLLM key config from imported data", {
      dbName: db.name,
      keyDocId,
    })
  }

  const aiConfigs = await db.allDocs<CustomAIProviderConfig>(
    docIds.getDocParams(DocumentType.AI_CONFIG, undefined, {
      include_docs: true,
    })
  )

  const updatedAIConfigs = aiConfigs.rows
    .map(row => row.doc)
    .filter((doc): doc is CustomAIProviderConfig => !!doc)
    .map(doc => ({
      ...doc,
      liteLLMModelId:
        doc.provider === BUDIBASE_AI_PROVIDER_ID && !environment.SELF_HOSTED
          ? doc.liteLLMModelId
          : IMPORT_PENDING_LITELLM_MODEL_ID,
    }))

  if (updatedAIConfigs.length) {
    await db.bulkDocs(updatedAIConfigs)
  }

  console.log("Finished LiteLLM import sanitization", {
    dbName: db.name,
    aiConfigCount: updatedAIConfigs.length,
    preservedBudibaseAIConfigCount: updatedAIConfigs.filter(
      c =>
        c.provider === BUDIBASE_AI_PROVIDER_ID &&
        c.liteLLMModelId !== IMPORT_PENDING_LITELLM_MODEL_ID
    ).length,
  })
}

// exports made before these were filtered out can still contain them
async function removeRuntimeDocuments(db: Database) {
  const responses = await Promise.all(
    RuntimeDocumentTypes.map(type => db.allDocs(docIds.getDocParams(type)))
  )
  const refs = responses.flatMap(response =>
    response.rows.map(row => ({
      _id: row.id,
      _rev: (row.value as RowValue).rev,
    }))
  )
  if (refs.length) {
    await db.bulkRemove(refs)
  }
}

const CLIENT_ASSETS = new Set([
  "budibase-client.js",
  "manifest.json",
  "chunks",
  "node_modules",
  ".bak",
])

export const importApp = async (
  appId: string,
  db: Database,
  template: TemplateType,
  opts: ImportAppOpts = {}
) => {
  const importOpts: ImportAppOpts = {
    updateAttachmentColumns: true,
    importObjStoreContents: true,
    preserveLiteLLMConfig: false,
    ...opts,
  }
  const prodAppId = dbCore.getProdWorkspaceID(appId)
  const objectStoreWorkspaceId = importOpts.objectStoreAppId ?? appId
  const objectStoreProdAppId = dbCore.getProdWorkspaceID(objectStoreWorkspaceId)
  const loadDatabase = async (stream: fs.ReadStream) => {
    const { ok } = await db.load(stream)
    if (!ok) {
      throw new Error("Error loading database dump from template.")
    }
    return ok
  }
  let ok: string
  const isTar = template.file && template?.file?.type?.endsWith("gzip")
  const isDirectory =
    template.file && (await fsp.lstat(template.file.path)).isDirectory()
  let tmpPath: string | undefined = undefined
  if (template.file && (isTar || isDirectory)) {
    tmpPath = isTar ? await untarFile(template.file) : template.file.path
    if (isTar && template.file.password) {
      await decryptFiles(tmpPath, template.file.password)
    }
    const contents = await fsp.readdir(tmpPath)
    const stillEncrypted = !!contents.find(name => name.endsWith(".enc"))
    if (stillEncrypted) {
      throw new BadRequestError(
        "Files are encrypted but no password has been supplied."
      )
    }
    const isPlugin = !!contents.find(name => name === "plugin.min.js")
    if (isPlugin) {
      throw new Error("Supplied file is a plugin - cannot import as app.")
    }
    const isInvalid = !contents.find(name => name === DB_EXPORT_FILE)
    if (isInvalid) {
      throw new Error(
        "App export does not appear to be valid - no DB file found."
      )
    }
    ok = await loadDatabase(fs.createReadStream(join(tmpPath, DB_EXPORT_FILE)))
    if (importOpts.importObjStoreContents) {
      const keepClient = importOpts.preserveClientAssets?.(
        (await db.get<Workspace>(DocumentType.WORKSPACE_METADATA)).version
      )
      const preserveClient = (path: string) =>
        keepClient && CLIENT_ASSETS.has(path.split("/")[0])
      const promises = []
      const excludedFiles = [GLOBAL_DB_EXPORT_FILE, DB_EXPORT_FILE]

      for (let filename of contents) {
        const path = join(tmpPath, filename)
        if (excludedFiles.includes(filename) || preserveClient(filename)) {
          continue
        }
        filename = join(objectStoreProdAppId, filename)
        if ((await fsp.lstat(path)).isDirectory()) {
          promises.push(
            objectStore.uploadDirectory(ObjectStoreBuckets.APPS, path, filename)
          )
        } else {
          promises.push(
            objectStore.upload({
              bucket: ObjectStoreBuckets.APPS,
              path,
              filename,
            })
          )
        }
      }
      await Promise.all(promises)
      const uploadedFiles = await fsp.readdir(tmpPath, { recursive: true })

      const filesToDelete: string[] = []
      await utils.parallelForeach(
        objectStore.listAllObjects(
          objectStore.ObjectStoreBuckets.APPS,
          objectStoreProdAppId
        ),
        async file => {
          if (!file.Key) {
            return
          }
          const prefix = `${objectStoreProdAppId}/`
          if (!file.Key.startsWith(prefix)) {
            return
          }
          const relativePath = file.Key.slice(prefix.length)
          // never delete attachment files - they are referenced by prod rows
          // which are not included in the export and cannot be re-uploaded
          if (
            !relativePath.startsWith(`${ATTACHMENT_DIRECTORY}/`) &&
            !preserveClient(relativePath) &&
            !uploadedFiles.includes(relativePath)
          ) {
            filesToDelete.push(file.Key)
          }
        },
        5
      )

      if (filesToDelete.length) {
        await objectStore.deleteFiles(
          objectStore.ObjectStoreBuckets.APPS,
          filesToDelete
        )
      }
    }
  } else {
    ok = await loadDatabase(await getTemplateStream(template))
  }
  await removeRuntimeDocuments(db)
  if (importOpts.updateAttachmentColumns) {
    await updateAttachmentColumns(prodAppId, db)
  }
  await updateAutomations(prodAppId, db)
  if (!importOpts.preserveLiteLLMConfig) {
    await sanitizeLiteLLMImportData(db)
  }

  await sdk.ai.configs.reconcileLiteLLMModels()

  // clear up afterward
  if (tmpPath) {
    await fsp.rm(tmpPath, { recursive: true, force: true })
  }
  return ok
}
