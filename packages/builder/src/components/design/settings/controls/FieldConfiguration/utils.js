import { normalizeFieldConfiguration } from "@budibase/shared-core"
import { FieldType } from "@budibase/types"

export const convertOldFieldFormat = fields =>
  (fields || []).map(normalizeFieldConfiguration)

export const getComponentForField = (field, schema) => {
  if (!field || !schema?.[field]) {
    return null
  }
  const type = schema[field].type
  return FieldTypeToComponentMap[type]
}

export const FieldTypeToComponentMap = {
  [FieldType.STRING]: "stringfield",
  [FieldType.NUMBER]: "numberfield",
  [FieldType.BIGINT]: "bigintfield",
  [FieldType.OPTIONS]: "optionsfield",
  [FieldType.ARRAY]: "multifieldselect",
  [FieldType.BOOLEAN]: "booleanfield",
  [FieldType.LONGFORM]: "longformfield",
  [FieldType.DATETIME]: "datetimefield",
  [FieldType.SIGNATURE_SINGLE]: "signaturesinglefield",
  [FieldType.ATTACHMENTS]: "attachmentfield",
  [FieldType.ATTACHMENT_SINGLE]: "attachmentsinglefield",
  [FieldType.LINK]: "relationshipfield",
  [FieldType.JSON]: "jsonfield",
  [FieldType.BARCODEQR]: "codescanner",
  [FieldType.BB_REFERENCE]: "bbreferencefield",
  [FieldType.BB_REFERENCE_SINGLE]: "bbreferencesinglefield",
}
