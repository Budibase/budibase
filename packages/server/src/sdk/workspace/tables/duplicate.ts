import { Table, WithoutDocMetadata } from "@budibase/types"
import { create } from "./create"
import { getAllInternalTables } from "./getters"
import { helpers } from "@budibase/shared-core"
import { getValidProjectIdsForDuplication } from "../projects/utils"

/**
 * Duplicates an internal table without its data
 * @param table - The table to duplicate
 * @param userId - The user performing the duplication
 * @returns The new duplicated table
 */
export async function duplicate(table: Table, userId?: string): Promise<Table> {
  const existingTables = await getAllInternalTables()
  const duplicatedName = helpers.duplicateName(
    table.name,
    existingTables.map(t => t.name)
  )

  const tableToCreate: WithoutDocMetadata<Table> = {
    name: duplicatedName,
    type: table.type,
    projectIds: await getValidProjectIdsForDuplication(table.projectIds),
    sourceType: table.sourceType,
    sourceId: table.sourceId,
    schema: { ...table.schema },
    primaryDisplay: table.primaryDisplay,
    views: {},
    indexes: table.indexes ? { ...table.indexes } : undefined,
    // Don't include any data/rows - this is intentionally empty
  }

  return await create(tableToCreate, undefined, userId)
}
