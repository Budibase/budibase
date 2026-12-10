import { v5 as uuidv5 } from "uuid"
import { context, roles } from "@budibase/backend-core"
import {
  FieldType,
  PermissionLevel,
  type Row,
  type Table,
} from "@budibase/types"
import { handleSearchIndexes } from "../../api/controllers/table/utils"
import { USERS_TABLE_SCHEMA } from "../../constants"
import { pageAllDocs } from "../../db/pageAllDocs"
import {
  generateRowID,
  getGlobalIDFromUserMetadataID,
  getUserMetadataParams,
  InternalTables,
} from "../../db/utils"
import sdk from "../../sdk"

const legacyLabels = {
  email: "Email",
  firstName: "First name",
  lastName: "Last name",
  roleId: "Role",
  status: "Status",
}

const detailsNamespace = "46db05a5-8583-430c-b757-a5c126b90ea0"

const prepareDetailsTable = async ({
  detailsId,
  projectIds,
}: {
  detailsId: string
  projectIds?: string[]
}) => {
  const db = context.getWorkspaceDB()
  let details = await db.tryGet<Table>(detailsId)
  if (!details) {
    details = {
      _id: detailsId,
      type: "table",
      name: "Legacy user details",
      projectIds,
      sourceId: USERS_TABLE_SCHEMA.sourceId,
      sourceType: USERS_TABLE_SCHEMA.sourceType,
      views: {},
      primaryDisplay: "userId",
      schema: Object.fromEntries(
        ["userId", ...Object.values(legacyLabels)].map(name => [
          name,
          { name, type: FieldType.STRING },
        ])
      ),
    }
    await db.put(details)
  }
  await sdk.permissions.setPermissions(detailsId, {
    readRole: roles.BUILTIN_ROLE_IDS.ADMIN,
    writeRole: roles.BUILTIN_ROLE_IDS.ADMIN,
  })
  const permissions = await sdk.permissions.getResourcePerms(detailsId)
  if (
    permissions[PermissionLevel.READ]?.role !== roles.BUILTIN_ROLE_IDS.ADMIN ||
    permissions[PermissionLevel.WRITE]?.role !== roles.BUILTIN_ROLE_IDS.ADMIN
  ) {
    throw new Error("Could not restrict access to legacy user details")
  }
  await sdk.tables.sqs.addTable(details)
}

const preserveLegacyValues = async ({
  labels,
  projectIds,
}: {
  labels: string[]
  projectIds?: string[]
}) => {
  const db = context.getWorkspaceDB()
  // Use the same table ID in both environments and on a partial retry.
  const detailsId =
    "ta_" +
    uuidv5(context.getDevWorkspaceId(), detailsNamespace).replaceAll("-", "")
  let detailsReady = false
  for await (const users of pageAllDocs<Row>({
    db,
    params: getUserMetadataParams(),
  })) {
    const rows = users.flatMap(user => {
      const fields = labels.filter(label => user[label] != null)
      if (!fields.length) {
        return []
      }
      const userId = getGlobalIDFromUserMetadataID(user._id!)
      return [
        {
          _id: generateRowID(detailsId, userId),
          tableId: detailsId,
          userId,
          ...Object.fromEntries(fields.map(label => [label, user[label]])),
        },
      ]
    })
    if (!rows.length) {
      continue
    }
    if (!detailsReady) {
      await prepareDetailsTable({ detailsId, projectIds })
      detailsReady = true
    }
    const existing = await db.getMultiple<Row>(
      rows.map(row => row._id),
      {
        allowMissing: true,
      }
    )
    const copied = new Set(existing.map(row => row._id))
    const pending = rows.filter(row => !copied.has(row._id))
    if (pending.length) {
      const results = await db.bulkDocs(pending)
      const failure = results.find(result => result.error)
      if (failure) {
        throw new Error(
          `Could not preserve legacy user details: ${failure.error}`
        )
      }
    }
  }
}

const migration = async () => {
  const db = context.getWorkspaceDB()
  const table = await db.tryGet<Table>(InternalTables.USER_METADATA)
  if (!table) {
    return
  }
  const removedAliases = new Map<string, string>()
  let repaired = false
  for (const [key, label] of Object.entries(legacyLabels)) {
    const alias = table.schema[label]
    const builtIn = USERS_TABLE_SCHEMA.schema[key]
    const canonical = table.schema[key]
    if (canonical?.name === label && canonical.type === builtIn.type) {
      canonical.name = key
      repaired = true
    }
    // Old grids persisted the canonical fieldName alongside the display label.
    if (
      alias?.name !== label ||
      alias.type !== builtIn.type ||
      !("fieldName" in alias) ||
      alias.fieldName !== key
    ) {
      continue
    }
    removedAliases.set(label, key)
    repaired = true
    table.schema[key] = { ...(table.schema[key] ?? alias), name: key }
    delete table.schema[label]
    if (table.primaryDisplay === label) {
      table.primaryDisplay = key
    }
  }
  if (!repaired) {
    return
  }

  if (removedAliases.size) {
    await preserveLegacyValues({
      labels: [...removedAliases.keys()],
      projectIds: table.projectIds,
    })
    if (table.indexes) {
      const fields = table.indexes.map(
        field => removedAliases.get(field) ?? field
      )
      table.indexes = [...new Set(fields)]
    }
  }
  // Update both indexes before saving so a failure can retry the repair.
  await handleSearchIndexes(table)
  await sdk.tables.sqs.addTable(table)
  // A normal schema save deletes removed fields from every row.
  await db.put(table)
}

// Replication copies the repaired prod schema to dev without its rows. Each
// environment needs its own original schema to identify the values to recover.
migration.skipDevSync = true

export default migration
