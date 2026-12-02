import {
  ArrayOperator,
  BasicOperator,
  Datasource,
  EmptyFilterOption,
  FieldConstraints,
  FieldType,
  FieldSubType,
  FormulaType,
  isArraySearchOperator,
  isBasicSearchOperator,
  isLogicalSearchOperator,
  isRangeSearchOperator,
  LegacyFilter,
  LogicalOperator,
  RangeOperator,
  RowSearchParams,
  SearchFilter,
  SearchFilterOperator,
  SearchFilters,
  SearchQueryFields,
  SearchResponse,
  SortJson,
  SortOrder,
  SortType,
  Table,
  UILogicalOperator,
  UISearchFilter,
  StringFieldSubType,
} from "@budibase/types"
import dayjs from "dayjs"
import { OperatorOptions, SqlNumberTypeRangeMap } from "./constants"
import { processSearchFilters } from "./utils"
import { deepGet, schema } from "./helpers"
import isPlainObject from "lodash/isPlainObject"
import isEmpty from "lodash/isEmpty"
import { decodeNonAscii } from "./helpers/schema"

const HBS_REGEX = /{{([^{].*?)}}/g
const LOGICAL_OPERATORS = Object.values(LogicalOperator)
const SEARCH_OPERATORS = [
  ...Object.values(BasicOperator),
  ...Object.values(ArrayOperator),
  ...Object.values(RangeOperator),
]

/**
 * Returns the valid operator options for a certain data type
 */
export const getValidOperatorsForType = (
  fieldType: {
    type: FieldType
    subtype?: FieldSubType
    formulaType?: FormulaType
    constraints?: FieldConstraints
  },
  field?: string,
  datasource?: Datasource & { tableId: any }
) => {
  const Op = OperatorOptions
  const stringOps = [
    Op.Equals,
    Op.NotEquals,
    Op.StartsWith,
    Op.Like,
    Op.Empty,
    Op.NotEmpty,
    Op.In,
    Op.NotIn,
  ]
  const numOps = [
    Op.Equals,
    Op.NotEquals,
    Op.MoreThan,
    Op.LessThan,
    Op.Empty,
    Op.NotEmpty,
    Op.In,
  ]
  const arrayOps = [
    Op.Contains,
    Op.NotContains,
    Op.ContainsAny,
    Op.Empty,
    Op.NotEmpty,
  ]
  let ops: {
    value: string
    label: string
  }[] = []
  const { type, formulaType, subtype } = fieldType
  if (type === FieldType.STRING) {
    if (subtype === StringFieldSubType.ARRAY) {
      ops = arrayOps
    } else {
      ops = stringOps
    }
  } else if (type === FieldType.NUMBER || type === FieldType.BIGINT) {
    ops = numOps
  } else if (type === FieldType.OPTIONS) {
    ops = [Op.Equals, Op.NotEquals, Op.Empty, Op.NotEmpty, Op.In, Op.NotIn]
  } else if (type === FieldType.ARRAY) {
    ops = arrayOps
  } else if (type === FieldType.BOOLEAN) {
    ops = [Op.Equals, Op.NotEquals, Op.Empty, Op.NotEmpty]
  } else if (type === FieldType.LONGFORM) {
    ops = stringOps
  } else if (type === FieldType.DATETIME) {
    ops = numOps
  } else if (type === FieldType.FORMULA && formulaType === FormulaType.STATIC) {
    ops = stringOps.concat([Op.MoreThan, Op.LessThan])
  } else if (type === FieldType.AI) {
    ops = stringOps.concat([Op.MoreThan, Op.LessThan])
  } else if (
    type === FieldType.BB_REFERENCE_SINGLE ||
    schema.isDeprecatedSingleUserColumn(fieldType)
  ) {
    ops = [Op.Equals, Op.NotEquals, Op.Empty, Op.NotEmpty, Op.In, Op.NotIn]
  } else if (type === FieldType.BB_REFERENCE) {
    ops = arrayOps
  } else if (type === FieldType.BARCODEQR) {
    ops = stringOps
  } else if (type === FieldType.LINK) {
    ops = [Op.Empty, Op.NotEmpty]
  }

  // Only allow equal/not equal for _id in SQL tables
  const externalTable = datasource?.tableId?.includes("datasource_plus")
  if (field === "_id" && externalTable) {
    ops = [Op.Equals, Op.NotEquals, Op.In, Op.NotIn]
  }

  return ops
}

/**
 * Operators whose empty-string values are treated as absent during cleanup.
 */
export const NoEmptyFilterStrings = [
  OperatorOptions.StartsWith.value,
  OperatorOptions.Like.value,
  OperatorOptions.Equals.value,
  OperatorOptions.NotEquals.value,
  OperatorOptions.Contains.value,
  OperatorOptions.NotContains.value,
  OperatorOptions.ContainsAny.value,
  OperatorOptions.In.value,
  OperatorOptions.NotIn.value,
] as (keyof SearchQueryFields)[]

/**
 * Operators whose empty-array values are always treated as absent during
 * cleanup.
 */
export const NoEmptyFilterArrays = [
  OperatorOptions.StartsWith.value,
  OperatorOptions.Like.value,
  OperatorOptions.Equals.value,
  OperatorOptions.NotEquals.value,
] as (keyof SearchQueryFields)[]

const AllowEmptyFilterArrays = [
  ArrayOperator.ONE_OF,
  ArrayOperator.NOT_ONE_OF,
  ArrayOperator.CONTAINS,
  ArrayOperator.NOT_CONTAINS,
  ArrayOperator.CONTAINS_ANY,
] as (keyof SearchQueryFields)[]

export function recurseLogicalOperators(
  filters: SearchFilters,
  fn: (f: SearchFilters) => SearchFilters
) {
  for (const logical of LOGICAL_OPERATORS) {
    if (filters[logical]) {
      filters[logical]!.conditions = filters[logical]!.conditions.map(
        condition => fn(condition)
      )
    }
  }
  return filters
}

/**
 * Removes empty filter values that are unsupported by their operator.
 *
 * Empty strings represent unconfigured filters. Empty array set filters are
 * only preserved when another configured filter makes their set semantics
 * relevant. For example, `{ oneOf: { status: [] } }` is treated as an empty
 * query so `onEmptyFilter` determines the result. When the same filter is in an
 * AND group with `{ equal: { type: "active" } }`, it is preserved because no
 * value belongs to an empty set, so the AND group must match no rows. Values
 * such as `0` and `false` must be preserved.
 */
const removeIgnoredEmptyFilters = (query: SearchFilters) => {
  removeEmptyFilterEntries({
    query,
    operators: NoEmptyFilterStrings,
    isEmptyValue: value => value == null || value === "",
  })
  removeEmptyFilterEntries({
    query,
    operators: NoEmptyFilterArrays,
    isEmptyValue: isEmptyArray,
  })
  query = recurseLogicalOperators(query, removeIgnoredEmptyFilters)
  return query
}

const hasConfiguredFilterValues = (query: SearchFilters): boolean => {
  for (const logical of LOGICAL_OPERATORS) {
    for (const condition of query[logical]?.conditions || []) {
      if (hasConfiguredFilterValues(condition)) {
        return true
      }
    }
  }

  for (const operator of SEARCH_OPERATORS) {
    const filter = query[operator]
    if (!filter || typeof filter !== "object") {
      continue
    }
    if (Object.values(filter).some(value => !isEmptyArray(value))) {
      return true
    }
  }

  return false
}

const removeEmptyFilterArrays = (query: SearchFilters) => {
  removeEmptyFilterEntries({
    query,
    operators: AllowEmptyFilterArrays,
    isEmptyValue: isEmptyArray,
  })
  return recurseLogicalOperators(query, removeEmptyFilterArrays)
}

export const cleanupQuery = (query: SearchFilters) => {
  query = removeIgnoredEmptyFilters(query)

  if (!hasConfiguredFilterValues(query)) {
    query = removeEmptyFilterArrays(query)
  }

  return query
}

function removeEmptyFilterEntries({
  query,
  operators,
  isEmptyValue,
}: {
  query: SearchFilters
  operators: (keyof SearchQueryFields)[]
  isEmptyValue: (value: unknown) => boolean
}) {
  for (const operator of operators) {
    const filter = query[operator]
    if (!filter || typeof filter !== "object") {
      continue
    }
    for (const [key, value] of Object.entries(filter)) {
      if (isEmptyValue(value)) {
        // @ts-expect-error Search filter types do not share an index signature
        delete filter[key]
      }
    }
  }
}

function isEmptyArray(value: unknown): boolean {
  return Array.isArray(value) && value.length === 0
}

/**
 * Removes a numeric prefix on field names designed to give fields uniqueness
 */
export const removeKeyNumbering = (key: string): string => {
  return getKeyNumbering(key).key
}

/**
 * Gets the part of the keys, returning the numeric prefix and the field name
 */
export const getKeyNumbering = (
  key: string
): { prefix?: string; key: string } => {
  if (typeof key === "string" && key.match(/\d[0-9]*:/g) != null) {
    const parts = key.split(":")
    // remove the number
    const number = parts.shift()
    return { prefix: `${number}:`, key: parts.join(":") }
  } else {
    return { key }
  }
}

/**
 * Generates a splitter which can be used to split columns from a context into
 * their components (number prefix, relationship column/table, column name)
 */
export class ColumnSplitter {
  tableNames: string[]
  tableIds: string[]
  relationshipColumnNames: string[]
  relationships: string[]
  aliases?: Record<string, string>
  columnPrefix?: string

  constructor(
    tables: Table[],
    opts?: {
      aliases?: Record<string, string>
      columnPrefix?: string
    }
  ) {
    this.tableNames = tables.map(table => table.name)
    this.tableIds = tables.map(table => table._id!)
    this.relationshipColumnNames = tables.flatMap(table =>
      Object.keys(table.schema).filter(
        columnName => table.schema[columnName].type === FieldType.LINK
      )
    )
    this.relationships = this.tableNames
      .concat(this.tableIds)
      .concat(this.relationshipColumnNames)
      // sort by length - makes sure there's no mis-matches due to similarities (sub column names)
      .sort((a, b) => b.length - a.length)

    if (opts?.aliases) {
      this.aliases = {}
      for (const [key, value] of Object.entries(opts.aliases)) {
        this.aliases[value] = key
      }
    }

    this.columnPrefix = opts?.columnPrefix
  }

  run(key: string): {
    numberPrefix?: string
    relationshipPrefix?: string
    tableName?: string
    column: string
  } {
    let { prefix, key: splitKey } = getKeyNumbering(key)

    let tableName: string | undefined = undefined
    if (this.aliases) {
      for (const possibleAlias of Object.keys(this.aliases || {})) {
        const withDot = `${possibleAlias}.`
        if (splitKey.startsWith(withDot)) {
          tableName = this.aliases[possibleAlias]!
          splitKey = splitKey.slice(withDot.length)
        }
      }
    }

    let relationship: string | undefined
    for (const possibleRelationship of this.relationships) {
      const withDot = `${possibleRelationship}.`
      if (splitKey.startsWith(withDot)) {
        const finalKeyParts = splitKey.split(withDot)
        finalKeyParts.shift()
        relationship = withDot
        splitKey = finalKeyParts.join(".")
        break
      }
    }

    if (this.columnPrefix) {
      if (splitKey.startsWith(this.columnPrefix)) {
        splitKey = decodeNonAscii(splitKey.slice(this.columnPrefix.length))
      }
    }

    return {
      tableName,
      numberPrefix: prefix,
      relationshipPrefix: relationship,
      column: splitKey,
    }
  }
}

/**
 * Builds a JSON query from the filter a SearchFilter definition
 * @param filter the builder filter structure
 */

function buildCondition(filter: undefined): undefined
function buildCondition(filter: SearchFilter): SearchFilters
function buildCondition(filter?: SearchFilter): SearchFilters | undefined {
  // Ignore empty or invalid filters
  if (!filter || !filter?.operator || !filter?.field) {
    return
  }

  const query: SearchFilters = {}
  const { operator, field, type, externalType } = filter
  let { value } = filter

  // Default the value for noValue fields to ensure they are correctly added
  // to the final query
  if (operator === "empty" || operator === "notEmpty") {
    value = null
  }

  const isHbs =
    typeof value === "string" && (value.match(HBS_REGEX) || []).length > 0

  // Parsing value depending on what the type is.
  switch (type) {
    case FieldType.DATETIME:
      if (!isHbs && operator !== "empty" && operator !== "notEmpty") {
        if (!value) {
          return
        }
        // Preserve timezone-less datetime strings so that the schema-aware
        // backend can handle them without applying the browser's timezone.
        if (typeof value !== "string" && isRangeSearchOperator(operator)) {
          query[operator] ??= {}
          query[operator][field] = value
          return query
        }
      }
      break
    case FieldType.NUMBER:
      if (typeof value === "string" && !isHbs) {
        if (operator === "oneOf" || operator === "notOneOf") {
          value = value.split(",").map(parseFloat)
        } else {
          value = parseFloat(value)
        }
      }
      break
    case FieldType.BOOLEAN:
      value = `${value}`.toLowerCase() === "true"
      break
    case FieldType.ARRAY:
      if (
        ["contains", "notContains", "containsAny"].includes(
          operator.toLocaleString()
        ) &&
        typeof value === "string"
      ) {
        value = value.split(",")
      }
      break
  }
  if (isRangeSearchOperator(operator)) {
    const key = externalType as keyof typeof SqlNumberTypeRangeMap
    const limits = SqlNumberTypeRangeMap[key] || {
      min: Number.MIN_SAFE_INTEGER,
      max: Number.MAX_SAFE_INTEGER,
    }

    query[operator] ??= {}
    query[operator][field] = {
      low: type === "number" ? limits.min : "0000-00-00T00:00:00.000Z",
      high: type === "number" ? limits.max : "9999-00-00T00:00:00.000Z",
    }
  } else if (operator === "rangeHigh" && value != null && value !== "") {
    query.range ??= {}
    query.range[field] = {
      ...query.range[field],
      high: value,
    }
  } else if (operator === "rangeLow" && value != null && value !== "") {
    query.range ??= {}
    query.range[field] = {
      ...query.range[field],
      low: value,
    }
  } else if (
    isBasicSearchOperator(operator) ||
    isArraySearchOperator(operator) ||
    isRangeSearchOperator(operator)
  ) {
    if (type === "boolean") {
      // TODO(samwho): I suspect this boolean transformation isn't needed anymore,
      // write some tests to confirm.

      // Transform boolean filters to cope with null.  "equals false" needs to
      // be "not equals true" "not equals false" needs to be "equals true"
      if (operator === "equal" && value === false) {
        query.notEqual = query.notEqual || {}
        query.notEqual[field] = true
      } else if (operator === "notEqual" && value === false) {
        query.equal = query.equal || {}
        query.equal[field] = true
      } else {
        query[operator] ??= {}
        query[operator][field] = value
      }
    } else {
      query[operator] ??= {}
      query[operator][field] = value
    }
  } else {
    throw new Error(`Unsupported operator: ${operator}`)
  }

  return query
}

export interface LegacyFilterSplit {
  allOr?: boolean
  onEmptyFilter?: EmptyFilterOption
  filters: SearchFilter[]
}

export function splitFiltersArray(filters: LegacyFilter[]) {
  const split: LegacyFilterSplit = {
    filters: [],
  }

  for (const filter of filters) {
    if ("operator" in filter && filter.operator === "allOr") {
      split.allOr = true
    } else if ("onEmptyFilter" in filter) {
      split.onEmptyFilter = filter.onEmptyFilter
    } else {
      split.filters.push(filter)
    }
  }

  return split
}

/**
 * Converts a **UISearchFilter** filter definition into a grouped
 * search query of type **SearchFilters**
 *
 * Legacy support remains for the old **SearchFilter[]** format.
 * These will be migrated to an appropriate **SearchFilters** object, if encountered
 */
export function buildQuery(
  filter?: UISearchFilter | LegacyFilter[]
): SearchFilters {
  if (!filter) {
    return {}
  }

  // Migrate legacy filters if required
  if (Array.isArray(filter)) {
    filter = processSearchFilters(filter)
    if (!filter) {
      return {}
    }
  }

  // Determine top level empty filter behaviour
  const query: SearchFilters = {}
  if (filter.onEmptyFilter) {
    query.onEmptyFilter = filter.onEmptyFilter
  } else {
    query.onEmptyFilter = EmptyFilterOption.RETURN_ALL
  }

  // Default to matching all groups/filters
  const operator = logicalOperatorFromUI(
    filter.logicalOperator || UILogicalOperator.ALL
  )

  query[operator] = {
    conditions: (filter.groups || []).map(group => {
      // Check if we contain more groups
      if (group.groups) {
        const searchFilter = buildQuery(group)

        // We don't define this properly in the types, but certain fields should
        // not be present in these nested search filters
        delete searchFilter.onEmptyFilter
        return searchFilter
      }

      // Otherwise handle filters
      const { allOr, onEmptyFilter, filters } = splitFiltersArray(
        group.filters || []
      )
      if (onEmptyFilter) {
        query.onEmptyFilter = onEmptyFilter
      }

      // logicalOperator takes precedence over allOr
      let operator = allOr ? LogicalOperator.OR : LogicalOperator.AND
      if (group.logicalOperator) {
        operator = logicalOperatorFromUI(group.logicalOperator)
      }
      return {
        [operator]: { conditions: filters.map(buildCondition).filter(f => f) },
      }
    }),
  }

  return query
}

function logicalOperatorFromUI(operator: UILogicalOperator): LogicalOperator {
  return operator === UILogicalOperator.ALL
    ? LogicalOperator.AND
    : LogicalOperator.OR
}

// The frontend can send single values for array fields sometimes, so to handle
// this we convert them to arrays at the controller level so that nothing below
// this has to worry about the non-array values.
export function fixupFilterArrays(filters: SearchFilters) {
  if (!filters) {
    return filters
  }
  for (const searchField of Object.values(ArrayOperator)) {
    const field = filters[searchField]
    if (field == null || !isPlainObject(field)) {
      continue
    }

    for (const key of Object.keys(field)) {
      if (Array.isArray(field[key])) {
        continue
      }

      const value = field[key] as any
      if (typeof value === "string") {
        field[key] = value.split(",").map((x: string) => x.trim())
      } else {
        field[key] = [value]
      }
    }
  }
  recurseLogicalOperators(filters, fixupFilterArrays)
  return filters
}

export function search<T extends Record<string, any>>(
  docs: T[],
  query: Omit<RowSearchParams, "tableId">
): SearchResponse<T> {
  let result = runQuery(docs, query.query)
  if (typeof query.sort === "string") {
    result = sort(
      result,
      query.sort,
      query.sortOrder || SortOrder.ASCENDING,
      query.sortType
    )
  } else if (query.sort) {
    result = multiSort(result, query.sort)
  }
  const totalRows = result.length
  if (query.limit) {
    result = limit(result, query.limit.toString())
  }
  const response: SearchResponse<T> = { rows: result }
  if (query.countRows) {
    response.totalRows = totalRows
  }
  return response
}

/**
 * Performs a client-side search on an array of data
 * @param docs the data
 * @param query the JSON query
 */
export function runQuery<T extends object>(
  docs: T[],
  query: SearchFilters
): T[] {
  if (!docs || !Array.isArray(docs)) {
    return []
  }
  if (!query) {
    return docs
  }

  query = cleanupQuery(query)
  query = fixupFilterArrays(query)

  return runQueryInternal({ docs, query })
}

interface RunQueryInternalParams<T extends object> {
  docs: T[]
  query: SearchFilters
}

function runQueryInternal<T extends object>({
  docs,
  query,
}: RunQueryInternalParams<T>): T[] {
  if (
    !hasFilters(query) &&
    query.onEmptyFilter === EmptyFilterOption.RETURN_NONE
  ) {
    return []
  }

  const match =
    (
      type: SearchFilterOperator,
      test: (docValue: any, testValue: any) => boolean
    ) =>
    (doc: T) => {
      for (const [key, testValue] of Object.entries(query[type] || {})) {
        const cleanKey = removeKeyNumbering(key)
        const valueToCheck = isLogicalSearchOperator(type)
          ? doc
          : deepGet(doc, cleanKey)
        let result: boolean
        if (
          !isLogicalSearchOperator(type) &&
          valueToCheck === undefined &&
          cleanKey.includes(".")
        ) {
          const [relField, ...rest] = cleanKey.split(".")
          const relVal = (doc as Record<string, any>)[relField]
          if (Array.isArray(relVal)) {
            const subPath = rest.join(".")
            const extracted = relVal.map(item =>
              item && typeof item === "object" ? deepGet(item, subPath) : undefined
            )
            if (
              type === BasicOperator.NOT_EQUAL ||
              type === ArrayOperator.NOT_CONTAINS
            ) {
              result = extracted.every(v => test(v, testValue))
            } else {
              result = extracted.some(v => test(v, testValue))
            }
          } else {
            result = test(valueToCheck, testValue)
          }
        } else {
          result = test(valueToCheck, testValue)
        }
        if (query.allOr && result) {
          return true
        } else if (!query.allOr && !result) {
          return false
        }
      }
      return !query.allOr
    }

  const stringMatch = match(
    BasicOperator.STRING,
    (docValue: any, testValue: any) => {
      if (!(typeof docValue === "string")) {
        return false
      }
      if (!(typeof testValue === "string")) {
        return false
      }
      return docValue.toLowerCase().startsWith(testValue.toLowerCase())
    }
  )

  const fuzzyMatch = match(
    BasicOperator.FUZZY,
    (docValue: any, testValue: any) => {
      if (!(typeof docValue === "string")) {
        return false
      }
      if (!(typeof testValue === "string")) {
        return false
      }
      return docValue.toLowerCase().includes(testValue.toLowerCase())
    }
  )

  const rangeMatch = match(
    RangeOperator.RANGE,
    (docValue: any, testValue: any) => {
      if (docValue == null || docValue === "") {
        return false
      }
      if (isPlainObject(testValue.low) && isEmpty(testValue.low)) {
        testValue.low = undefined
      }

      if (isPlainObject(testValue.high) && isEmpty(testValue.high)) {
        testValue.high = undefined
      }

      if (testValue.low == null && testValue.high == null) {
        return false
      }

      const docNum = +docValue
      if (!isNaN(docNum)) {
        const lowNum = +testValue.low
        const highNum = +testValue.high
        if (!isNaN(lowNum) && !isNaN(highNum)) {
          return docNum >= lowNum && docNum <= highNum
        } else if (!isNaN(lowNum)) {
          return docNum >= lowNum
        } else if (!isNaN(highNum)) {
          return docNum <= highNum
        }
      }

      const docDate = dayjs(docValue)
      if (docDate.isValid()) {
        const lowDate = dayjs(testValue.low || "0000-00-00T00:00:00.000Z")
        const highDate = dayjs(testValue.high || "9999-00-00T00:00:00.000Z")
        if (lowDate.isValid() && highDate.isValid()) {
          return (
            (docDate.isAfter(lowDate) && docDate.isBefore(highDate)) ||
            docDate.isSame(lowDate) ||
            docDate.isSame(highDate)
          )
        } else if (lowDate.isValid()) {
          return docDate.isAfter(lowDate) || docDate.isSame(lowDate)
        } else if (highDate.isValid()) {
          return docDate.isBefore(highDate) || docDate.isSame(highDate)
        }
      }

      if (testValue.low != null && testValue.high != null) {
        return docValue >= testValue.low && docValue <= testValue.high
      } else if (testValue.low != null) {
        return docValue >= testValue.low
      } else if (testValue.high != null) {
        return docValue <= testValue.high
      }

      return false
    }
  )

  // This function exists to check that either the docValue is equal to the
  // testValue, or if the docValue is an object or array of objects, that the
  // _id of the docValue is equal to the testValue.
  const _valueMatches = (docValue: any, testValue: any) => {
    if (Array.isArray(docValue)) {
      for (const item of docValue) {
        if (_valueMatches(item, testValue)) {
          return true
        }
      }
      return false
    }

    if (
      docValue &&
      typeof docValue === "object" &&
      typeof testValue === "string"
    ) {
      return docValue._id === testValue
    }

    if (docValue === testValue) {
      return true
    }

    if (docValue == null && testValue != null) {
      return false
    }

    if (docValue != null && testValue == null) {
      return false
    }

    const leftDate = dayjs(docValue)
    if (leftDate.isValid()) {
      const rightDate = dayjs(testValue)
      if (rightDate.isValid()) {
        return leftDate.isSame(rightDate)
      }
    }

    return false
  }

  const not =
    <T extends any[]>(f: (...args: T) => boolean) =>
    (...args: T): boolean =>
      !f(...args)

  const equalMatch = match(BasicOperator.EQUAL, _valueMatches)
  const notEqualMatch = match(BasicOperator.NOT_EQUAL, not(_valueMatches))

  const _empty = (docValue: any) => {
    if (typeof docValue === "string") {
      return docValue === ""
    }
    if (Array.isArray(docValue)) {
      return docValue.length === 0
    }
    if (docValue && typeof docValue === "object") {
      return Object.keys(docValue).length === 0
    }
    return docValue == null
  }

  const emptyMatch = match(BasicOperator.EMPTY, _empty)
  const notEmptyMatch = match(BasicOperator.NOT_EMPTY, not(_empty))

  const _oneOf = (docValue: any, testValue: any) => {
    if (typeof testValue === "string") {
      testValue = testValue.split(",")
    }

    if (typeof docValue === "number") {
      testValue = testValue.map((item: string) => parseFloat(item))
    }

    if (!Array.isArray(testValue)) {
      return false
    }

    return testValue.some(item => _valueMatches(docValue, item))
  }

  const oneOf = match(ArrayOperator.ONE_OF, _oneOf)
  const notOneOf = match(ArrayOperator.NOT_ONE_OF, not(_oneOf))

  const _contains =
    (f: "some" | "every") => (docValue: any, testValue: any) => {
      if (!Array.isArray(docValue)) {
        return false
      }

      if (typeof testValue === "string") {
        testValue = testValue.split(",")
        if (typeof docValue[0] === "number") {
          testValue = testValue.map((item: string) => parseFloat(item))
        }
      }

      if (!Array.isArray(testValue)) {
        return false
      }

      return testValue[f](item => _valueMatches(docValue, item))
    }

  const contains = match(
    ArrayOperator.CONTAINS,
    (docValue: any, testValue: any) => {
      if (Array.isArray(testValue) && testValue.length === 0) {
        return true
      }
      return _contains("every")(docValue, testValue)
    }
  )
  const notContains = match(ArrayOperator.NOT_CONTAINS, not(_contains("every")))
  const containsAny = match(ArrayOperator.CONTAINS_ANY, _contains("some"))

  const and = match(
    LogicalOperator.AND,
    (docValue: T, conditions: SearchFilters[]) => {
      if (!conditions.length) {
        return false
      }
      for (const condition of conditions) {
        const matchesCondition = runQueryInternal({
          docs: [docValue],
          query: condition,
        })
        if (!matchesCondition.length) {
          return false
        }
      }
      return true
    }
  )
  const or = match(
    LogicalOperator.OR,
    (docValue: T, conditions: SearchFilters[]) => {
      if (!conditions.length) {
        return false
      }
      for (const condition of conditions) {
        const matchesCondition = runQueryInternal({
          docs: [docValue],
          query: {
            ...condition,
            allOr: true,
          },
        })
        if (matchesCondition.length) {
          return true
        }
      }
      return false
    }
  )

  const docMatch = (doc: T) => {
    const filterFunctions: Record<SearchFilterOperator, (doc: T) => boolean> = {
      string: stringMatch,
      fuzzy: fuzzyMatch,
      range: rangeMatch,
      equal: equalMatch,
      notEqual: notEqualMatch,
      empty: emptyMatch,
      notEmpty: notEmptyMatch,
      oneOf: oneOf,
      notOneOf: notOneOf,
      contains: contains,
      containsAny: containsAny,
      notContains: notContains,
      [LogicalOperator.AND]: and,
      [LogicalOperator.OR]: or,
    }

    const results = Object.entries(query || {})
      .filter(
        ([key, value]) =>
          !["allOr", "onEmptyFilter"].includes(key) &&
          value &&
          Object.keys(value).length > 0
      )
      .map(([key]) => {
        return filterFunctions[key as SearchFilterOperator]?.(doc) ?? false
      })

    // there are no filters - logical operators can cover this up
    if (!hasFilters(query)) {
      return true
    } else if (query.allOr) {
      return results.some(result => result === true)
    } else {
      return results.every(result => result === true)
    }
  }

  return docs.filter(docMatch)
}

/**
 * Performs a client-side sort from the equivalent server-side lucene sort
 * parameters.
 * @param docs the data
 * @param sort the sort column
 * @param sortOrder the sort order ("ascending" or "descending")
 * @param sortType the type of sort ("string" or "number")
 */
export function sort<T extends Record<string, any>>(
  docs: T[],
  sort: keyof T,
  sortOrder: SortOrder,
  sortType = SortType.STRING
): T[] {
  if (!sort || !sortOrder || !sortType) {
    return docs
  }

  const parse = (x: any) => {
    if (x == null) {
      return x
    }
    if (sortType === "string") {
      return `${x}`
    }
    return parseFloat(x)
  }

  return docs.slice().sort((a, b) => {
    const colA = parse(a[sort])
    const colB = parse(b[sort])

    const result = colB == null || colA > colB ? 1 : -1
    if (sortOrder.toLowerCase() === "descending") {
      return result * -1
    }

    return result
  })
}

export function multiSort<T extends Record<string, any>>(
  docs: T[],
  sorts: SortJson
): T[] {
  const sortEntries = Object.entries(sorts)
  if (!sortEntries.length) {
    return docs
  }

  const parse = (value: any, type?: SortType) => {
    if (value == null) {
      return value
    }
    if (type === SortType.NUMBER) {
      return parseFloat(value)
    }
    return `${value}`
  }

  return docs.slice().sort((a, b) => {
    for (const [field, sortInfo] of sortEntries) {
      const valueA = parse(a[field], sortInfo.type)
      const valueB = parse(b[field], sortInfo.type)

      if (valueA === valueB) {
        continue
      }

      let result
      if (valueA == null) {
        result = -1
      } else if (valueB == null || valueA > valueB) {
        result = 1
      } else {
        result = -1
      }

      return sortInfo.direction === SortOrder.DESCENDING ? result * -1 : result
    }
    return 0
  })
}

/**
 * Limits the specified docs to the specified number of rows from the equivalent
 * server-side lucene limit parameters.
 * @param docs the data
 * @param limit the number of docs to limit to
 */
export function limit<T>(docs: T[], limit: string | number): T[] {
  const numLimit = typeof limit === "number" ? limit : parseFloat(limit)
  if (isNaN(numLimit)) {
    return docs
  }
  return docs.slice(0, numLimit)
}

export const hasFilters = (query?: SearchFilters) => {
  if (!query) {
    return false
  }
  const check = (filters: SearchFilters): boolean => {
    for (const logical of LOGICAL_OPERATORS) {
      if (filters[logical]) {
        for (const condition of filters[logical]?.conditions || []) {
          const result = check(condition)
          if (result) {
            return result
          }
        }
      }
    }
    for (const search of SEARCH_OPERATORS) {
      const searchValue = filters[search]
      if (!searchValue || typeof searchValue !== "object") {
        continue
      }
      const filtered = Object.entries(searchValue).filter(entry => {
        const valueDefined =
          entry[1] !== undefined || entry[1] !== null || entry[1] !== ""
        // not empty is an edge case, null is allowed for it - this is covered by test cases
        return search === BasicOperator.NOT_EMPTY || valueDefined
      })
      if (filtered.length !== 0) {
        return true
      }
    }
    return false
  }
  return check(query)
}
