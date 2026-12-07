// API errors are plain objects such as { message, status }, not Error
// instances, so read a field from whatever was thrown. Empty values count as
// missing.
export const errorField = (
  error: unknown,
  field: "message" | "error" = "message"
): string | undefined => {
  if (typeof error !== "object" || error === null || !(field in error)) {
    return undefined
  }
  const value = Reflect.get(error, field)
  return value ? String(value) : undefined
}
