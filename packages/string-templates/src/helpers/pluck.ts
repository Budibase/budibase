import { pluckSafeProperty } from "./safeProperty"

interface PluckLookup {
  values: object
  path: string
}

export const pluckCollection = ({ values, path }: PluckLookup) => {
  if (values === null || typeof values !== "object") {
    return ""
  }

  const collection = Array.isArray(values) ? values : Object.values(values)
  return pluckSafeProperty({ values: collection, path })
}
