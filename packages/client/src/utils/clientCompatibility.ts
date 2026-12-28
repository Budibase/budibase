import type { AppNavigationLink, ClientCompatibility } from "@budibase/types"

export const navigationUrl = ({
  item,
  compatibility,
}: {
  item: AppNavigationLink
  compatibility?: ClientCompatibility
}) => {
  if (
    item.type === "sublinks" &&
    !item.parentLinkEnabled &&
    compatibility?.submenuLinks === false
  ) {
    return undefined
  }
  return item.url
}

export const createNumberChangeHandler = () => {
  let timer: ReturnType<typeof setTimeout>
  const cancel = () => clearTimeout(timer)
  const change = ({
    value,
    onChange,
    debounceMs,
    compatibility,
  }: {
    value: number | string | null
    onChange?: (event: { value: number | string | null }) => void
    debounceMs?: number
    compatibility?: ClientCompatibility
  }) => {
    cancel()
    if (debounceMs == null && compatibility?.debounceNumberFields === false) {
      onChange?.({ value })
      return
    }
    timer = setTimeout(
      () => onChange?.({ value }),
      Number(debounceMs ?? 500) || 0
    )
  }
  return { change, cancel }
}
