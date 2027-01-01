/**
 * Duplicates a name with respect to a collection of existing names
 * e.g.
 *    name           all names          result
 *   ------        -----------         --------
 * ("foo")       ["foo"]              "foo 1"
 * ("foo")       ["foo", "foo 1"]     "foo 2"
 * ("foo 1")     ["foo", "foo 1"]     "foo 2"
 * ("foo")       ["foo", "foo 2"]     "foo 1"
 *
 * Repl
 */
export const duplicateName = (name: string, allNames: string[]) => {
  const baseName = name.replace(/\s\d+$/, "")
  const existingNames = new Set(allNames)

  let number = 1
  while (existingNames.has(`${baseName} ${number}`)) {
    number++
  }

  return `${baseName} ${number}`
}

/**
 * More flexible alternative to the above function, which handles getting the
 * next sequential name from an array of existing items while accounting for
 * any type of prefix, and being able to deeply retrieve that name from the
 * existing item array.
 *
 * Examples with a prefix of "foo":
 * [] => "foo"
 * ["foo"] => "foo2"
 * ["foo", "foo6"] => "foo7"
 *
 * Examples with a prefix of "foo " (space at the end):
 * [] => "foo"
 * ["foo"] => "foo 2"
 * ["foo", "foo 6"] => "foo 7"
 *
 * @param items the array of existing items
 * @param prefix the string prefix of each name, including any spaces desired
 * @param getName optional function to extract the name for an item, if not a
 *  flat array of strings
 */
export const getSequentialName = <T extends any>(
  items: T[] | null,
  prefix: string | null,
  {
    getName,
    numberFirstItem,
    separator = "",
  }: {
    getName?: (item: T) => string
    numberFirstItem?: boolean
    separator?: string
  } = {}
) => {
  if (!prefix?.length) {
    return ""
  }
  const trimmedPrefix = prefix.trim()
  const firstName = numberFirstItem ? `${prefix}1` : trimmedPrefix
  if (!items?.length) {
    return firstName
  }
  let max = 0
  items.forEach(item => {
    const name = getName?.(item) ?? item
    if (typeof name !== "string" || !name.startsWith(trimmedPrefix)) {
      return
    }
    const split = name.split(trimmedPrefix)
    if (split.length !== 2) {
      return
    }
    if (split[1].trim() === "") {
      split[1] = "1"
    }
    const num = parseInt(split[1])
    if (num > max) {
      max = num
    }
  })
  return max === 0 ? firstName : `${prefix}${separator}${max + 1}`
}
