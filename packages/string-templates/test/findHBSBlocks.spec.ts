import { findHBSBlocks, processString } from "../src/index"

describe("findHBSBlocks", () => {
  it.each(["", "hello there", "{name}", "{{name", "name}}"])(
    "returns no blocks for non-template text %j",
    input => {
      expect(findHBSBlocks(input)).toEqual([])
    }
  )

  it.each([null, undefined, 42])(
    "tolerates a non-string runtime input %j",
    input => {
      expect(findHBSBlocks(input as unknown as string)).toEqual([])
    }
  )

  it("finds complete double and triple brace blocks", () => {
    expect(findHBSBlocks("{{ hello }} there {{{ name }}}")).toEqual([
      "{{ hello }}",
      "{{{ name }}}",
    ])
  })

  it.each([
    "{{name\n}}",
    "{{name\r\n}}",
    "{{\nname\n}}",
    "{{name\t\n  }}",
    "{{{name\n}}}",
  ])("finds a multiline or whitespace-containing block %j", block => {
    expect(findHBSBlocks(block)).toEqual([block])
  })

  it("keeps adjacent blocks separate and in source order", () => {
    expect(
      findHBSBlocks("start {{first\n}}{{{second}}} end {{third}}")
    ).toEqual(["{{first\n}}", "{{{second}}}", "{{third}}"])
  })

  it("does not consume text between multiline blocks", () => {
    expect(findHBSBlocks("{{first\n}} text\n{{second\r\n}}")).toEqual([
      "{{first\n}}",
      "{{second\r\n}}",
    ])
  })

  it("returns the same blocks across repeated calls", () => {
    const input = "{{first\n}} and {{second}}"
    expect(findHBSBlocks(input)).toEqual(["{{first\n}}", "{{second}}"])
    expect(findHBSBlocks(input)).toEqual(["{{first\n}}", "{{second}}"])
  })

  it("recognizes a multiline expression that Handlebars renders", async () => {
    const input = "Hello {{name\n}}"
    expect(findHBSBlocks(input)).toEqual(["{{name\n}}"])
    expect(await processString(input, { name: "Ada" })).toBe("Hello Ada")
  })

  it("supports multiline blocks when processing only found values", async () => {
    expect(
      await processString(
        "{{missing}} and {{name\n}}",
        { name: "Ada" },
        {
          onlyFound: true,
        }
      )
    ).toBe("{{missing}} and Ada")
  })
})
