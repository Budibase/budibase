import { HTTPError } from "@budibase/backend-core"
import type { Table, TableRequest } from "@budibase/types"
import { getLinkedTableIDs } from "../../../db/linkedRows/linkUtils"
import {
  breakExternalTableId,
  isExternalTable,
  isExternalTableID,
} from "../../../integrations/utils"
import {
  mergeProjectAssignmentResults,
  projectAssignmentResult,
  withoutProjectAssignmentResult,
} from "../projects/results"
import sdk from "../.."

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

export interface SaveTableInput {
  input: TableRequest
  userId?: string
  updateTable: (
    table: TableRequest
  ) => Promise<{ table: Table; oldTable?: Table }>
}

export const saveFromRequest = async ({
  input,
  userId,
  updateTable,
}: SaveTableInput) => {
  const table = withoutProjectAssignmentResult(input)
  return await sdk.projects.doWithProjectAssignmentsLock(async () => {
    const renaming = table._rename
    const isCreate = !table._id
    let previousTable: Table | undefined

    if (!isExternalTable(table)) {
      if (table._id) {
        previousTable = await sdk.tables.getTable(table._id)
      }
      table.projectIds = await sdk.projects.resolveUpdatedProjectIds({
        projectIds: table.projectIds,
        currentProjectIds: previousTable?.projectIds,
      })
    }

    let savedTable: Table
    let eventPreviousTable: Table | undefined
    if (isCreate) {
      savedTable = await sdk.tables.create(table, undefined, userId)
    } else {
      const { table: updatedTable, oldTable } = await updateTable(table)
      savedTable = updatedTable

      eventPreviousTable = oldTable
    }
    if (renaming) {
      await sdk.ai.agents.renameColumnInApprovalRules({
        table: savedTable,
        renaming,
      })
      await sdk.views.renameLinkedViews(savedTable, renaming)
    }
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
        await sdk.projects.propagateSavedResource({
          previousResource: previousTable,
          savedResource: savedTable,
        })
      )
    }

    if (newLinkedTableIds.length) {
      const persistedTable = await sdk.tables.getTable(savedTable._id!)
      savedTable._rev = persistedTable._rev
      savedTable.projectIds = persistedTable.projectIds
    }

    return {
      savedTable,
      eventPreviousTable,
      projectAssignment: mergeProjectAssignmentResults(projectAssignments),
    }
  })
}

export const duplicateById = async ({
  tableId,
  userId,
}: {
  tableId: string
  userId?: string
}) =>
  sdk.projects.doWithProjectAssignmentsLock(async () => {
    const table = await sdk.tables.getTable(tableId)

    if (isExternalTable(table)) {
      throw new HTTPError("Cannot duplicate external tables", 422)
    }

    const duplicatedTable = await sdk.tables.duplicate(table, userId)

    return { table, duplicatedTable }
  })
