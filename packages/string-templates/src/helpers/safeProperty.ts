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
  const tokens = /\.?(?:\[([^\]]*)\]|([^.[\]]+))/gy

  while (tokens.lastIndex < input.length) {
    const token = tokens.exec(input)
    if (!token) {
      return []
    }
    segments.push(token[1] ?? token[2])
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

export const getSafeProperty = ({ context, path }: PropertyLookup) => {
  const segments = parsePropertyPath(path)
  if (!segments.length || segments.some(key => forbiddenProperties.has(key))) {
    return undefined
  }
  if (typeof context === "function") {
    return undefined
  }
  if (context === null || typeof context !== "object") {
    return context
  }

  // Cloud's get and pluck prefer an exact column name before interpreting the path.
  if (
    !Array.isArray(path) &&
    Object.prototype.hasOwnProperty.call(context, path)
  ) {
    return readOwnValue({ context, key: String(path) })
  }

  const matchDottedKeys = typeof path !== "string" || !path.includes("[")
  let current: unknown = context
  for (let index = 0; index < segments.length; index++) {
    if (current === null || typeof current !== "object") {
      return undefined
    }
    let key = segments[index]
    if (matchDottedKeys) {
      while (key.endsWith("\\") && index + 1 < segments.length) {
        key = key.slice(0, -1) + "." + segments[++index]
      }
      while (
        index + 1 < segments.length &&
        !Object.prototype.hasOwnProperty.call(current, key)
      ) {
        key += "." + segments[++index]
      }
    }
    current = readOwnValue({ context: current, key })
  }
  return current
}

export const getSafeObject = ({ context, path }: ObjectLookup) => {
  if (typeof path !== "string" && typeof path !== "number") {
    return {}
  }

  const segments = parsePropertyPath(path)
  const last = segments.at(-1)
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
  const paths = Array.isArray(properties) ? properties : [properties]
  const result = {}
  for (const path of paths) {
    const picked = getSafeObject({ context, path })
    if (!Array.isArray(picked)) {
      Object.assign(result, picked)
    }
  }
  return result
}
