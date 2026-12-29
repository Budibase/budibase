import { context, locks } from "@budibase/backend-core"
import { DocumentInsertResponse } from "@budibase/nano"
import { LockName, LockType, RenameColumn, Table } from "@budibase/types"
import { isExternalTableID } from "../../../integrations/utils"
import sdk from "../../index"
import { isExternal } from "./utils"

import { cloneDeep } from "lodash"
import * as external from "./external"
import * as internal from "./internal"

export * as external from "./external"
export * as internal from "./internal"

// A schema save and import reconciliation must agree on column renames and deletions.
export const withTableSchemaLock = async <T>({
  tableId,
  task,
}: {
  tableId: string
  task: () => Promise<T>
}) => {
  const { result } = await locks.doWithLock(
    {
      name: LockName.TABLE_SCHEMA,
      type: LockType.AUTO_EXTEND,
      resource: `${context.getWorkspaceId()}:${tableId}`,
    },
    task
  )
  return result
}

export async function saveTable(table: Table): Promise<Table> {
  const db = context.getWorkspaceDB()
  let resp: DocumentInsertResponse
  if (isExternalTableID(table._id!)) {
    const datasource = await sdk.datasources.get(table.sourceId!)
    datasource.entities![table.name] = table
    resp = await db.put(datasource)
  } else {
    resp = await db.put(table)
  }

  let tableClone = cloneDeep(table)
  tableClone._rev = resp.rev
  return tableClone
}

export async function update(
  table: Table,
  renaming?: RenameColumn,
  opts?: { skipDefinitionRebuildLock?: boolean }
) {
  const tableId = table._id
  if (isExternal({ table })) {
    const datasourceId = table.sourceId!
    await external.save(datasourceId, table, { tableId, renaming })
  } else {
    await internal.save(table, {
      tableId,
      renaming,
      skipDefinitionRebuildLock: opts?.skipDefinitionRebuildLock,
    })
  }
}
