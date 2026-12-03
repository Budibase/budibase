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

export const getSafeProperty = ({ context, path }: PropertyLookup) => {
  if (
    context === null ||
    typeof context !== "object" ||
    (typeof path !== "string" && typeof path !== "number")
  ) {
    return undefined
  }

  const segments = String(path).split(".")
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

export const getSafeObject = ({ context, path }: ObjectLookup) => {
  if (typeof path !== "string" && typeof path !== "number") {
    return {}
  }

  const segments = String(path)
    .split(/[[.\]]/)
    .filter(Boolean)
  const last = segments[segments.length - 1]
  const value = getSafeProperty({ context, path: segments.join(".") })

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
