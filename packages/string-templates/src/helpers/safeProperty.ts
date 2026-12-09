const forbiddenProperties = new Set(["constructor", "prototype", "__proto__"])

export type PropertyPath = string | number | (string | number)[]

interface PropertyLookup {
  context: unknown
  path: PropertyPath
}

interface ObjectLookup {
  context: object
  path: string | number | undefined
}

interface CollectionLookup {
  values: unknown[]
  path: PropertyPath
}

interface PickLookup {
  context: object
  properties: string | string[]
}

const parsePropertyPath = (path: PropertyPath) => {
  if (Array.isArray(path)) {
    const segments: string[] = []
    for (const key of path) {
      if (typeof key !== "string" && typeof key !== "number") {
        return []
      }
      segments.push(String(key))
    }
    return segments
  }
  if (typeof path !== "string" && typeof path !== "number") {
    return []
  }
  const input = String(path)
  if (input.startsWith(".")) {
    return []
  }

  const segments: string[] = []
  let index = 0
  while (index < input.length) {
    if (input[index] === ".") {
      index++
    }
    if (input[index] === "[") {
      const end = input.indexOf("]", index + 1)
      if (end === -1) {
        return []
      }
      segments.push(input.slice(index + 1, end))
      index = end + 1
      continue
    }
    const start = index
    while (
      index < input.length &&
      input[index] !== "." &&
      input[index] !== "[" &&
      input[index] !== "]"
    ) {
      index++
    }
    if (index === start) {
      return []
    }
    segments.push(input.slice(start, index))
  }
  return segments
}

const readOwnValue = ({ context, key }: { context: unknown; key: string }) => {
  if (
    context === null ||
    (typeof context !== "object" && typeof context !== "string") ||
    forbiddenProperties.has(key)
  ) {
    return undefined
  }
  const property = Object.getOwnPropertyDescriptor(context, key)
  if (property && "value" in property && typeof property.value !== "function") {
    return property.value
  }
}

const rowData = (context: unknown) => {
  if (typeof context === "function") {
    return undefined
  }
  if (context === null || typeof context !== "object") {
    return context
  }
  const entries = Object.keys(context).flatMap(key => {
    const value = readOwnValue({ context, key })
    return value === undefined ? [] : [[key, value]]
  })
  const data = Object.fromEntries(entries)
  return Array.isArray(context)
    ? Object.assign(new Array(context.length), data)
    : data
}

const missingColumn = Symbol("missing column")

// Cloud looks for literal column names, joining dotted components when needed.
const lookupColumn = ({
  context,
  segments,
}: {
  context: object
  segments: string[]
}) => {
  let current: unknown = context
  for (let index = 0; index < segments.length; index++) {
    if (current === null || typeof current !== "object") {
      return missingColumn
    }
    let key = segments[index]
    while (key.endsWith("\\") && index + 1 < segments.length) {
      key = key.slice(0, -1) + "." + segments[++index]
    }
    while (!Object.prototype.hasOwnProperty.call(current, key)) {
      if (index + 1 === segments.length) {
        return missingColumn
      }
      key += "." + segments[++index]
    }
    current = readOwnValue({ context: current, key })
  }
  return current
}

export const getSafeProperty = ({ context, path }: PropertyLookup) => {
  if (path == null) {
    return rowData(context)
  }
  const parsed = parsePropertyPath(path)
  const columns = typeof path === "string" ? path.split(".") : parsed
  const segments = parsed.length ? parsed : columns
  if (
    !segments.length ||
    (!parsed.length && columns.includes("")) ||
    segments.some(key => forbiddenProperties.has(key))
  ) {
    return undefined
  }
  if (context === null || typeof context !== "object") {
    return typeof context === "function" ? undefined : context
  }
  if (
    !Array.isArray(path) &&
    Object.prototype.hasOwnProperty.call(context, path)
  ) {
    return readOwnValue({ context, key: String(path) })
  }
  const value = lookupColumn({ context, segments: columns })
  if (value !== missingColumn) {
    return value
  }
  if (typeof path === "string" && path.includes("[") && parsed.length) {
    return parsed.reduce<unknown>(
      (current, key) => readOwnValue({ context: current, key }),
      context
    )
  }
}

export const getSafeObject = ({ context, path }: ObjectLookup) => {
  if (!path) {
    return rowData(context)
  }
  if (typeof path !== "string" && typeof path !== "number") {
    return {}
  }

  const segments = parsePropertyPath(path)
  const last = segments[segments.length - 1]
  const value = segments.reduce<unknown>(
    (current, key) => readOwnValue({ context: current, key }),
    context
  )

  if (last === undefined || !value) {
    return {}
  }
  return last !== "" && Number.isFinite(Number(last))
    ? [value]
    : { [last]: value }
}

export const pluckSafeProperty = ({ values, path }: CollectionLookup) =>
  values
    .map(value => getSafeProperty({ context: value, path }))
    .filter(value => value !== undefined)

export const pickSafeProperties = ({ context, properties }: PickLookup) => {
  const paths = Array.isArray(properties)
    ? properties
    : [properties].filter(Boolean)
  const result = {}
  for (const path of paths) {
    const picked = getSafeObject({ context, path })
    if (!picked || typeof picked !== "object" || Array.isArray(picked)) {
      continue
    }
    // The Cloud pick helper merges an object-valued hash into the result.
    const hash = readOwnValue({ context: picked, key: "hash" })
    if (hash && typeof hash === "object" && !Array.isArray(hash)) {
      Object.assign(result, rowData(hash))
    } else {
      Object.assign(result, picked)
    }
  }
  return result
}
