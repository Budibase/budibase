import {
  cache,
  db as dbCore,
  DesignDocuments,
  HTTPError,
  objectStore,
} from "@budibase/backend-core"
import {
  Database,
  Document,
  DocumentType,
  DocumentTypesToImport,
  RowValue,
  Workspace,
} from "@budibase/types"
import { usesBundledClient } from "../../../utilities/fileSystem/clientVersion"
import { getWorkspaceMigrationCacheKey } from "../../../workspaceMigrations"
import { processMigrations } from "../../../workspaceMigrations/migrationsProcessor"
import backups from "../backups"
import {
  USER_METDATA_PREFIX,
  LINK_USER_METADATA_PREFIX,
} from "../../../db/utils"

export type FileAttributes = {
  type: string
  path: string
}

const DESIGN_DOCUMENTS_TO_IMPORT = [
  DesignDocuments.SQLITE,
  DesignDocuments.MIGRATIONS,
]

const IMPORT_BATCH_SIZE = 1000

async function getNewWorkspaceMetadata(
  tempDb: Database,
  workspaceDb: Database
): Promise<Workspace> {
  // static doc denoting workspace information
  const docId = DocumentType.WORKSPACE_METADATA
  try {
    const [tempMetadata, workspaceMetadata] = await Promise.all([
      tempDb.get<Workspace>(docId),
      workspaceDb.get<Workspace>(docId),
    ])
    return {
      ...workspaceMetadata,
      automationErrors: undefined,
      theme: tempMetadata.theme,
      customTheme: tempMetadata.customTheme,
      snippets: tempMetadata.snippets,
      features: tempMetadata.features,
      icon: tempMetadata.icon,
      navigation: tempMetadata.navigation,
      scripts: tempMetadata.scripts,
      type: tempMetadata.type,
      version: tempMetadata.version,
      revertableVersion: undefined,
      revertToStoredClient: undefined,
    }
  } catch (err: any) {
    throw new Error(
      `Unable to retrieve workspace metadata for import - ${err.message}`
    )
  }
}

function mergeUpdateAndDeleteDocuments({
  updateDocs,
  deleteDocs,
  metadata,
}: {
  updateDocs: Document[]
  deleteDocs: Document[]
  metadata: Workspace
}) {
  // compress the documents to create and to delete (if same ID, then just update the rev)
  const updatesById = new Map(updateDocs.map(doc => [doc._id, doc]))
  const finalToDelete = []
  for (let deleteDoc of deleteDocs) {
    const found = updatesById.get(deleteDoc._id)
    if (found) {
      found._rev = deleteDoc._rev
    } else {
      finalToDelete.push(deleteDoc)
    }
  }

  const finalDocs = [...updateDocs, ...finalToDelete, metadata]
  return finalDocs
}

async function removeImportableDocuments(db: Database) {
  // get the references to the documents, not the whole document
  const docPromises = []
  for (let docType of DocumentTypesToImport) {
    docPromises.push(db.allDocs(dbCore.getDocParams(docType)))
  }
  let documentRefs: { _id: string; _rev: string }[] = []
  for (let response of await Promise.all(docPromises)) {
    documentRefs = documentRefs.concat(
      response.rows
        // never delete/replace user-metadata rows or their relationship links
        .filter(
          row =>
            !row.id.startsWith(USER_METDATA_PREFIX) &&
            !row.id.startsWith(LINK_USER_METADATA_PREFIX)
        )
        .map(row => ({
          _id: row.id,
          _rev: (row.value as RowValue).rev,
        }))
    )
  }

  const designDocs = await db.getMultiple(DESIGN_DOCUMENTS_TO_IMPORT, {
    allowMissing: true,
  })
  documentRefs.push(
    ...designDocs.map(doc => ({
      _id: doc._id!,
      _rev: doc._rev!,
    }))
  )

  // add deletion key
  const uniqueMap = new Map<string, Document>()
  documentRefs.forEach(doc => {
    uniqueMap.set(doc._id!, doc)
  })
  return Array.from(uniqueMap.values()).map(ref => ({ _deleted: true, ...ref }))
}

async function getImportableDocuments(db: Database) {
  // get the whole document
  const docPromises = []
  for (let docType of DocumentTypesToImport) {
    docPromises.push(
      db.allDocs<Document>(
        dbCore.getDocParams(docType, null, { include_docs: true })
      )
    )
  }

  // map the responses to the document itself
  let documents: Document[] = []
  for (let response of await Promise.all(docPromises)) {
    documents = documents.concat(
      response.rows
        // never import user-metadata rows or their relationship links
        .filter(
          row =>
            !row.id.startsWith(USER_METDATA_PREFIX) &&
            !row.id.startsWith(LINK_USER_METADATA_PREFIX)
        )
        .map(row => row.doc!)
    )
  }

  const designDocs = await db.getMultiple(DESIGN_DOCUMENTS_TO_IMPORT, {
    allowMissing: true,
  })
  documents.push(...designDocs)

  // remove the _rev, stops it being written
  const uniqueMap = new Map<string, Document>()
  documents.forEach(doc => {
    delete doc._rev
    uniqueMap.set(doc._id!, doc)
  })
  return Array.from(uniqueMap.values())
}

export async function updateWithExport(
  workspaceId: string,
  file: FileAttributes,
  password?: string
) {
  const devId = dbCore.getDevWorkspaceID(workspaceId)
  const tempName = `temp_${devId}`
  const tempDb = dbCore.getDB(tempName)
  const workspaceDb = dbCore.getDB(devId)

  try {
    const template = {
      file: {
        type: file.type!,
        path: file.path!,
        password,
      },
    }

    const prodId = dbCore.getProdWorkspaceID(devId)
    const published = (await dbCore.dbExists(prodId))
      ? await dbCore
          .getDB(prodId)
          .tryGet<Workspace>(DocumentType.WORKSPACE_METADATA)
      : undefined
    const hasPinnedClient =
      !!published &&
      !usesBundledClient(published.version) &&
      (await objectStore.objectExists(
        objectStore.ObjectStoreBuckets.APPS,
        objectStore.clientLibraryPath(prodId)
      ))
    await backups.importApp(devId, tempDb, template, {
      preserveClientAssets: version =>
        hasPinnedClient || usesBundledClient(version),
      updateAttachmentColumns: true,
    })
    const newMetadata = await getNewWorkspaceMetadata(tempDb, workspaceDb)
    // Two pinned clients share one storage path. Keep the version in sync with the files.
    if (hasPinnedClient && !usesBundledClient(newMetadata.version)) {
      newMetadata.version = published.version
    }
    // get the documents to copy
    const toUpdate = await getImportableDocuments(tempDb)
    // clear out the old documents
    const toDelete = await removeImportableDocuments(workspaceDb)

    // get existing tables to ensure we only import rows for newly created tables
    const existingTablesRes = await workspaceDb.allDocs(
      dbCore.getDocParams(DocumentType.TABLE)
    )
    const existingTableIds = new Set(existingTablesRes.rows.map(row => row.id))

    const getTableIdFromRowId = (rowId: string) => {
      // rowId format: ro_<tableId>_<uuid> where tableId is like ta_123
      const parts = rowId.split("_")
      if (parts.length >= 3) {
        return `${parts[1]}_${parts[2]}`
      }
      return null
    }

    const isRowOfExistingTable = (docId?: string) => {
      if (!docId || !docId.startsWith("ro_")) {
        return false
      }
      const tableId = getTableIdFromRowId(docId)
      return tableId ? existingTableIds.has(tableId) : false
    }

    const filteredUpdate = toUpdate.filter(
      doc => !isRowOfExistingTable(doc._id)
    )
    const filteredDelete = toDelete.filter(
      doc => !isRowOfExistingTable(doc._id)
    )

    // now bulk update documents - add new ones, delete old ones and update common ones
    const documents = mergeUpdateAndDeleteDocuments({
      updateDocs: filteredUpdate,
      deleteDocs: filteredDelete,
      metadata: newMetadata,
    })
    const rowDocs: Document[] = []
    const workspaceDocs: Document[] = []
    for (const doc of documents) {
      if (doc._id?.startsWith(`${DocumentType.ROW}_`)) {
        rowDocs.push(doc)
      } else {
        workspaceDocs.push(doc)
      }
    }
    const results = await workspaceDb.bulkDocs(workspaceDocs)
    if (results.some(r => r.error)) {
      throw new HTTPError("Error importing documents", 500)
    }

    let partialImport = false
    for (let offset = 0; offset < rowDocs.length; offset += IMPORT_BATCH_SIZE) {
      try {
        const results = await workspaceDb.bulkDocs(
          rowDocs.slice(offset, offset + IMPORT_BATCH_SIZE)
        )
        if (results.some(r => r.error)) {
          partialImport = true
        }
      } catch (err) {
        console.log("Error importing workspace table rows", err)
        partialImport = true
      }
    }

    await cache.destroy(getWorkspaceMigrationCacheKey(devId))
    await processMigrations(devId)
    return { partialImport }
  } finally {
    await tempDb.destroy()
  }
}
