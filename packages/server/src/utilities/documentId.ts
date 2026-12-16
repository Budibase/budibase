import { HTTPError } from "@budibase/backend-core"
import { getDocumentType, isTableId } from "@budibase/shared-core"
import { DocumentType, SEPARATOR } from "@budibase/types"

/** Reject IDs from another workspace document namespace before using them. */
export function assertDocumentIdType(
  id: unknown,
  ...types: DocumentType[]
): asserts id is string {
  const actualType = typeof id === "string" ? getDocumentType(id) : undefined
  if (actualType === undefined || !types.includes(actualType)) {
    throw new HTTPError("Invalid document ID", 400)
  }
}

function isCompleteExternalTableID(id: string) {
  const type = getDocumentType(id)
  if (
    type !== DocumentType.DATASOURCE &&
    type !== DocumentType.DATASOURCE_PLUS
  ) {
    return false
  }
  const prefix = `${type}${SEPARATOR}`
  const tableSeparator = `${SEPARATOR}${SEPARATOR}`
  const tableSeparatorIndex = id.indexOf(tableSeparator, prefix.length)

  return (
    tableSeparatorIndex > prefix.length &&
    tableSeparatorIndex + tableSeparator.length < id.length
  )
}

export function assertTableId(id: unknown): asserts id is string {
  if (
    typeof id !== "string" ||
    (!isTableId(id) && !isCompleteExternalTableID(id))
  ) {
    throw new HTTPError("Invalid table ID", 400)
  }
}
