const forbiddenProperties = new Set(["constructor", "prototype", "__proto__"])

interface PropertyLookup {
  context: object
  path: string | number
}

interface ObjectLookup {
  context: object
  path: string | number | undefined
}

interface CollectionLookup {
  values: object[]
  path: string
}

interface PickLookup {
  context: object
  properties: string | string[]
}

const parsePropertyPath = (path: string | number) => {
  const segments: string[] = []
  const tokens = /\[([^\]]*)\]|([^.[\]]+)|\./gy
  const input = String(path)

  while (tokens.lastIndex < input.length) {
    const token = tokens.exec(input)
    if (!token) {
      return []
    }
    const segment = token[1] ?? token[2]
    if (segment !== undefined) {
      segments.push(segment)
    }
  }
  return segments
}

interface SegmentLookup {
  context: object
  segments: string[]
}

const lookupSegments = ({ context, segments }: SegmentLookup) => {
  if (context === null || typeof context !== "object") {
    return undefined
  }
  let current: object = context

  for (const [index, segment] of segments.entries()) {
    if (forbiddenProperties.has(segment)) {
      return undefined
    }

    const property = Object.getOwnPropertyDescriptor(current, segment)
    if (
      !property ||
      !("value" in property) ||
      typeof property.value === "function"
    ) {
      return undefined
    }

    if (index === segments.length - 1) {
      return property.value
    }

    if (property.value === null || typeof property.value !== "object") {
      return undefined
    }
    current = property.value
  }
}

export const getSafeProperty = ({ context, path }: PropertyLookup) => {
  if (typeof path !== "string" && typeof path !== "number") {
    return undefined
  }
  return lookupSegments({ context, segments: parsePropertyPath(path) })
}

export const getSafeObject = ({ context, path }: ObjectLookup) => {
  if (typeof path !== "string" && typeof path !== "number") {
    return {}
  }

  const segments = parsePropertyPath(path)
  const last = segments.at(-1)
  const value = lookupSegments({ context, segments })

  if (last === undefined || value === undefined) {
    return {}
  }
  return /^\d+$/.test(last) ? [value] : { [last]: value }
}

export const pluckSafeProperty = ({ values, path }: CollectionLookup) =>
  values
    .map(value => getSafeProperty({ context: value, path }))
    .filter(value => value !== undefined)

export const pickSafeProperties = ({ context, properties }: PickLookup) => {
  const paths = Array.isArray(properties) ? properties : [properties]
  const result = {}
  for (const path of paths) {
    Object.assign(result, getSafeObject({ context, path }))
  }
  return result
}
