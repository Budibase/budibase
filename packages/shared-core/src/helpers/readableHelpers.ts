export function formatBytes(bytes: string | number | undefined, spacer = "") {
  const units = ["B", "KB", "MB", "GB", "TB", "PB", "EB", "ZB", "YB"]
  const byteIncrements = 1024
  let unit = 0
  let size = typeof bytes === "string" ? parseInt(bytes, 10) : bytes || 0
  const fractionDigits = (value: number) =>
    Number(value.toFixed(1)) < 10 && unit > 0 ? 1 : 0
  // compare the rounded value, so 1048575 shows 1.0MB and not 1024KB
  while (
    unit < units.length - 1 &&
    Number(size.toFixed(fractionDigits(size))) >= byteIncrements
  ) {
    size /= byteIncrements
    unit++
  }
  return `${size.toFixed(fractionDigits(size))}${spacer}${units[unit]}`
}
