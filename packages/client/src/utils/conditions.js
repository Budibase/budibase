import { QueryUtils } from "@budibase/frontend-core"
import { EmptyFilterOption } from "@budibase/types"
import { processStringSync } from "@budibase/string-templates"

export const getEnabledConditions = conditions => {
  if (!conditions?.length) {
    return []
  }
  return conditions.filter(condition => !condition.disabled)
}

export const getActiveConditions = conditions => {
  if (!conditions?.length) {
    return []
  }

  return getEnabledConditions(conditions).filter(condition => {
    // Parse values into correct types
    if (condition.valueType === "number") {
      condition.referenceValue = parseFloat(condition.referenceValue)
      condition.newValue = parseFloat(condition.newValue)
    } else if (condition.valueType === "datetime") {
      if (condition.referenceValue) {
        condition.referenceValue = new Date(
          condition.referenceValue
        ).toISOString()
      }
      if (condition.newValue) {
        condition.newValue = new Date(condition.newValue).toISOString()
      }
    } else if (condition.valueType === "boolean") {
      condition.referenceValue =
        `${condition.referenceValue}`.toLowerCase() === "true"
      condition.newValue = `${condition.newValue}`.toLowerCase() === "true"
    }

    // Build lucene compatible condition expression
    const luceneCondition = {
      ...condition,
      type: condition.valueType,
      field: "newValue",
      value: condition.referenceValue,
    }

    let query = QueryUtils.buildQuery([luceneCondition])
    query.onEmptyFilter = EmptyFilterOption.RETURN_NONE
    const result = QueryUtils.runQuery([luceneCondition], query)
    return result.length > 0
  })
}

export const reduceConditionActions = ({ conditions, compatibility }) => {
  let settingUpdates = {}
  let visible = null

  conditions?.forEach(condition => {
    if (condition.action === "show") {
      visible = true
    } else if (condition.action === "hide") {
      visible = false
    } else if (condition.setting) {
      const additive =
        condition.additiveColumns ?? compatibility?.additiveColumns ?? true
      settingUpdates[condition.setting] = additive
        ? mergeColumnSettings({
            previous: settingUpdates[condition.setting],
            next: condition.settingValue,
          })
        : condition.settingValue
    }
  })

  return { settingUpdates, visible }
}

const isColumnConfig = value =>
  Array.isArray(value) &&
  value.length > 0 &&
  value.every(col => col?.field != null && col.active !== undefined)

// Multiple conditions updating the same column config combine additively:
// a column is shown if any active condition shows it.
const mergeColumnSettings = ({ previous, next }) => {
  if (!isColumnConfig(previous) || !isColumnConfig(next)) {
    return next
  }
  const previouslyActive = new Set(
    previous.filter(col => col.active).map(col => col.field)
  )
  return next.map(col => ({
    ...col,
    active: !!col.active || previouslyActive.has(col.field),
  }))
}

export const enrichGridConditions = (conditions, context) => {
  return conditions?.map(condition => {
    return {
      ...condition,
      referenceValue: processStringSync(
        condition.referenceValue || "",
        context
      ),
      newValue: processStringSync(condition.newValue || "", context),
    }
  })
}
