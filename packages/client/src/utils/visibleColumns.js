// Accepts an array, or the comma separated string a bound multi-select
// resolves to, and returns a clean list of column field names.
export const parseVisibleColumns = value => {
  const list = Array.isArray(value) ? value : `${value ?? ""}`.split(",")
  return list.map(field => `${field}`.trim()).filter(field => field.length)
}

// Shows only the listed columns and hides every other column of the schema.
// Without a list the overrides are returned untouched.
export const applyVisibleColumns = ({ overrides, visibleColumns, schema }) => {
  const visibleFields = parseVisibleColumns(visibleColumns)
  if (!visibleFields.length) {
    return overrides
  }
  const fields = new Set([
    ...Object.keys(schema || {}),
    ...Object.keys(overrides),
  ])
  const result = { ...overrides }
  fields.forEach(field => {
    result[field] = { ...result[field], visible: visibleFields.includes(field) }
  })
  return result
}
