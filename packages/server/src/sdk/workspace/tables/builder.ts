import { cache, context, HTTPError, users } from "@budibase/backend-core"
import { isAllowedDisplayField, isTableId } from "@budibase/shared-core"
import {
  type ContextUser,
  FieldType,
  INTERNAL_TABLE_SOURCE_ID,
  InternalTable,
  type Table,
  type TableSchema,
  TableSourceType,
  UserStatus,
} from "@budibase/types"
import sdk from "../.."
import { isDevWorkspaceID, WorkspaceStatus } from "../../../db/utils"
import { processUser } from "../../../utilities/global"
import { emitTableSave, prepareTable, propagateTableProjects } from "./save"

export class TableInputError extends Error {}

interface Column {
  name: string
  type: FieldType.STRING | FieldType.NUMBER | FieldType.BOOLEAN
  required: boolean
}

export interface CreateTable {
  name: string
  columns: Column[]
  primaryDisplay?: string
  projectIds?: string[]
}

export interface AddColumns {
  tableId: string
  expectedRevision: string
  columns: Column[]
}

const addFields = ({
  schema,
  columns,
}: {
  schema: TableSchema
  columns: Column[]
}) => {
  const names = new Set(Object.keys(schema).map(name => name.toLowerCase()))
  for (const { name, type, required } of columns) {
    if (
      !name.trim() ||
      name !== name.trim() ||
      name.startsWith("_") ||
      Object.hasOwn(Object.prototype, name)
    ) {
      throw new TableInputError("Invalid column name.")
    }
    const key = name.toLowerCase()
    if (names.has(key)) {
      throw new TableInputError(`Column "${name}" already exists.`)
    }
    names.add(key)
    schema[name] = { name, type, constraints: { type, presence: required } }
  }
  return schema
}

const isNative = (table: Table) =>
  !!table._id &&
  isTableId(table._id) &&
  table._id !== InternalTable.USER_METADATA &&
  table.sourceType === TableSourceType.INTERNAL &&
  table.sourceId === INTERNAL_TABLE_SOURCE_ID

// One authenticated request, bound to one development workspace.
export const forBuilder = async ({
  user,
  workspaceId,
}: {
  user: ContextUser
  workspaceId: string
}) => {
  const tenantId = context.getTenantId()
  if (
    !user?._id ||
    user.status === UserStatus.INACTIVE ||
    user.tenantId !== tenantId ||
    !workspaceId ||
    !isDevWorkspaceID(workspaceId) ||
    context.getTenantIDFromWorkspaceID(workspaceId) !== tenantId
  ) {
    throw new HTTPError("Workspace access denied.", 403)
  }
  const metadata = await cache.workspace.getWorkspaceMetadata(workspaceId)
  if (
    !("appId" in metadata) ||
    metadata.appId !== workspaceId ||
    metadata.tenantId !== tenantId ||
    metadata.status !== WorkspaceStatus.DEV
  ) {
    throw new HTTPError("Workspace not found.", 404)
  }
  const owner = await processUser(user, { appId: workspaceId })
  if (!users.isAdminOrBuilder(owner, workspaceId)) {
    throw new HTTPError("Workspace access denied.", 403)
  }
  const checkScope = () => {
    if (
      context.getWorkspaceId() !== workspaceId ||
      context.getTenantId() !== tenantId
    ) {
      throw new HTTPError("Workspace access denied.", 403)
    }
  }
  const list = async (): Promise<Table[]> => {
    checkScope()
    return (await sdk.tables.getAllInternalTables()).filter(isNative)
  }
  const get = async (tableId: string): Promise<Table> => {
    const table = (await list()).find(table => table._id === tableId)
    if (!table)
      throw new TableInputError(
        "Native table not found in the configured workspace."
      )
    return table
  }

  const write = async (build: () => Promise<Table>): Promise<Table> => {
    checkScope()
    const change = await sdk.projects.doWithProjectAssignmentsLock(async () => {
      const table = await build()
      const previousTable = await prepareTable(table)
      const savedTable = table._id
        ? (
            await sdk.tables.internal.save(table, {
              tableId: table._id,
              userId: user._id,
            })
          ).table
        : await sdk.tables.create(table, undefined, user._id)
      await propagateTableProjects({ previousTable, savedTable })
      return { isCreate: !previousTable, previousTable, savedTable }
    })
    await emitTableSave(change)
    return change.savedTable
  }

  const create = ({ name, columns, primaryDisplay, projectIds }: CreateTable) =>
    write(async () => {
      if (!name.trim() || name !== name.trim())
        throw new TableInputError("Invalid table name.")
      if (
        (await sdk.tables.getAllInternalTables()).some(
          table => table.name.toLowerCase() === name.toLowerCase()
        )
      ) {
        throw new TableInputError(`Table "${name}" already exists.`)
      }
      const eligible = columns.filter(column =>
        isAllowedDisplayField(column.name, column.type)
      )
      if (
        primaryDisplay !== undefined &&
        !eligible.some(column => column.name === primaryDisplay)
      ) {
        throw new TableInputError(
          "The primary display column must be an eligible column in the table schema."
        )
      }
      return {
        name,
        type: "table",
        sourceId: INTERNAL_TABLE_SOURCE_ID,
        sourceType: TableSourceType.INTERNAL,
        primaryDisplay: primaryDisplay ?? eligible[0]?.name,
        schema: addFields({ schema: {}, columns }),
        projectIds,
      }
    })

  const addColumns = ({ tableId, expectedRevision, columns }: AddColumns) =>
    write(async () => {
      const table = await get(tableId)
      if (!expectedRevision || table._rev !== expectedRevision) {
        throw new TableInputError(
          "The table changed. Inspect it again before editing."
        )
      }
      addFields({ schema: table.schema, columns })
      return table
    })

  return { list, get, create, addColumns }
}

export type BuilderTables = Awaited<ReturnType<typeof forBuilder>>
