import { generateId } from "@budibase/bbui"

export interface PickerOption {
  id?: string
  label: string | null
  value: string | null
}

// Options can be saved without ids, or with duplicate ids, which breaks the
// keyed list in the options drawer.
export const ensureOptionIds = (options?: PickerOption[] | null) => {
  const seen = new Set<string>()
  return (options || []).map(option => {
    const id = option.id && !seen.has(option.id) ? option.id : generateId()
    seen.add(id)
    return { ...option, id }
  })
}
