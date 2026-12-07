import { type PropertyPath, pluckSafeProperty } from "./safeProperty"

interface PluckLookup {
  values: object
  path: PropertyPath
}

export const pluckCollection = ({ values, path }: PluckLookup) => {
  if (!Array.isArray(values)) {
    return ""
  }
  return pluckSafeProperty({ values, path })
}
