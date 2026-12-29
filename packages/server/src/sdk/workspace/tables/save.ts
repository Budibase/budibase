import { events, HTTPError } from "@budibase/backend-core"
import { canBeDisplayColumn, helpers } from "@budibase/shared-core"
import type { Table } from "@budibase/types"
import sdk from "../.."
import { getLinkedTableIDs } from "../../../db/linkedRows/linkUtils"
import {
  breakExternalTableId,
  isExternalTable,
  isExternalTableID,
} from "../../../integrations/utils"
import {
  projectAssignmentResult,
  mergeProjectAssignmentResults,
} from "../../../utilities/projects"

const getNewLinkedTableIds = ({
  previousTable,
  savedTable,
}: {
  previousTable?: Table
  savedTable: Table
}) => {
  const previousIds = new Set(
    previousTable ? getLinkedTableIDs(previousTable.schema) : []
  )
  return Array.from(new Set(getLinkedTableIDs(savedTable.schema))).filter(
    tableId => tableId !== savedTable._id && !previousIds.has(tableId)
  )
}

function checkDefaultFields(table: Table) {
  for (const [key, field] of Object.entries(table.schema)) {
    if (!("default" in field) || field.default == null) {
      continue
    }
    if (helpers.schema.isRequired(field.constraints)) {
      throw new HTTPError(
        `Cannot make field "${key}" required, it has a default value.`,
        400
      )
    }
  }
}

const guardTable = async ({
  table,
  previousTable,
}: {
  table: Table
  previousTable?: Table
}) => {
  checkDefaultFields(table)

  if (
    !table.primaryDisplay ||
    canBeDisplayColumn(table.schema[table.primaryDisplay]?.type)
  ) {
    return
  }

  // Allow an existing invalid display field to remain unchanged.
  if (table._id) {
    const previous = previousTable ?? (await sdk.tables.getTable(table._id))
    if (previous.primaryDisplay === table.primaryDisplay) {
      return
    }
  }

  throw new HTTPError(
    `Column "${table.primaryDisplay}" cannot be used as a display type.`,
    400
  )
}

export const prepareTableSave = async ({
  table,
  previousTable,
}: {
  table: Table
  previousTable?: Table
}) => {
  if (!isExternalTable(table)) {
    if (!table._id) {
      table.projectIds = await sdk.projects.resolveProjectIds(table.projectIds)
    } else {
      previousTable ??= await sdk.tables.getTable(table._id)
      table.projectIds = await sdk.projects.resolveUpdatedProjectIds({
        projectIds: table.projectIds,
        currentProjectIds: previousTable.projectIds,
      })
    }
  }

  await guardTable({ table, previousTable })

  return previousTable
}

export interface TableChange {
  previousTable?: Table
  savedTable: Table
}

export const propagateTableProjects = async ({
  previousTable,
  savedTable,
}: TableChange) => {
  const projectAssignments = []
  const newLinkedTableIds = !isExternalTable(savedTable)
    ? getNewLinkedTableIds({ previousTable, savedTable })
    : []
  const existingProjectIds = new Set(savedTable.projectIds || [])
  const newLinkedTables = await sdk.tables.getTables(newLinkedTableIds)
  for (const linkedTable of newLinkedTables) {
    const assignmentOwner = isExternalTableID(linkedTable._id!)
      ? await sdk.datasources.get(
          breakExternalTableId(linkedTable._id!).datasourceId
        )
      : linkedTable
    const reciprocalProjectIds = (assignmentOwner.projectIds || []).filter(
      projectId => !existingProjectIds.has(projectId)
    )
    projectAssignments.push(
      await projectAssignmentResult(
        sdk.projects.propagateProjectIdsToDependencySubtrees({
          blockedResourceIds: [assignmentOwner._id!],
          dependencyIds: [savedTable._id!],
          projectIds: reciprocalProjectIds,
        })
      )
    )
  }

  if (!isExternalTable(savedTable)) {
    projectAssignments.push(
      await projectAssignmentResult(
        sdk.projects.propagateProjectDependencyChanges({
          rootResourceId: savedTable._id!,
          currentProjectIds: savedTable.projectIds,
          previousProjectIds: previousTable?.projectIds || [],
          previousResource: previousTable,
          savedResource: savedTable,
        })
      )
    )
  }

  if (newLinkedTableIds.length) {
    const persistedTable = await sdk.tables.getTable(savedTable._id!)
    savedTable._rev = persistedTable._rev
    savedTable.projectIds = persistedTable.projectIds
  }

  return mergeProjectAssignmentResults(projectAssignments)
}

export const emitTableSaveEvent = async ({
  isCreate,
  savedTable,
  previousTable,
}: TableChange & { isCreate: boolean }) => {
  if (isCreate) {
    await events.table.created(savedTable)
  } else if (previousTable) {
    await events.table.updated(previousTable, savedTable)
  }
}
