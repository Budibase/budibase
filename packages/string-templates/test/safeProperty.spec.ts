import { getJsHelperList, makePropSafe, processString } from "../src"

describe("template property helpers", () => {
  it.each([undefined, null, "invalid"])(
    "returns an empty string when the JS pluck collection is %s",
    collection => {
      expect(getJsHelperList().pluck(collection, "name")).toBe("")
    }
  )

  it("returns an empty array when the JS pluck collection is empty", () => {
    expect(getJsHelperList().pluck({}, "name")).toEqual([])
  })

  it("reads own nested values", async () => {
    const output = await processString(
      '{{get "profile.name" user}} {{getObject "profile.name" user}} {{pluck users "profile.name"}} {{pick "profile.name" user}}',
      {
        user: { profile: { name: "Ada" } },
        users: [{ profile: { name: "Ada" } }],
      }
    )

    expect(output).toBe('Ada {"name":"Ada"} Ada {"name":"Ada"}')
  })

  it("reads a bracketed property with get and pluck", async () => {
    const path = makePropSafe("Table 1")
    const row = { "Table 1": "Ada" }
    const output = await processString("{{get path row}} {{pluck rows path}}", {
      path,
      row,
      rows: [row],
    })

    expect(output).toBe("Ada Ada")
  })

  it.each([".profile", "profile.", "profile..name"])(
    "treats the malformed path %s as missing",
    async path => {
      const user = { profile: { name: "Ada" } }
      const output = await processString(
        "{{get path user}}|{{pluck users path}}|{{getObject path user}}|{{pick path user}}",
        { path, user, users: [user] }
      )

      expect(output).toBe("||{}|{}")
    }
  )

  it("preserves dots inside bracketed properties across JS helpers", () => {
    const helpers = getJsHelperList()
    const path = `rows[0].${makePropSafe("a.b")}`
    const context = { rows: [{ "a.b": "literal", a: { b: "nested" } }] }

    expect(helpers.get(path, context)).toBe("literal")
    expect(helpers.pluck([context], path)).toEqual(["literal"])
    expect(helpers.getObject(path, context)).toEqual({ "a.b": "literal" })
    expect(helpers.pick([path], context)).toEqual({ "a.b": "literal" })
  })

  it("picks multiple properties for a block", async () => {
    const output = await processString(
      "{{#pick fields user}}{{name}} is {{age}}{{/pick}}",
      {
        fields: ["profile.name", "profile.age"],
        user: { profile: { name: "Ada", age: 32 } },
      }
    )

    expect(output).toBe("Ada is 32")
  })

  it.each([
    ['{{get "constructor.constructor" this}}', ""],
    ['{{first (pluck (arrayify this) "constructor.constructor")}}', ""],
    ['{{getObject "constructor.constructor" this}}', "{}"],
    ['{{pick "constructor.constructor" this}}', "{}"],
    ['{{lookup (pick "constructor.constructor" this) "constructor"}}', ""],
  ])(
    "does not expose prototype properties through %s",
    async (template, expected) => {
      const output = await processString(template, {})

      expect(output).toBe(expected)
    }
  )

  it.each([undefined, null, true, {}])(
    "returns an empty object for an invalid JS getObject path %s",
    path => {
      expect(getJsHelperList().getObject(path, { name: "Ada" })).toEqual({})
    }
  )

  it("reads a numeric JS getObject path", () => {
    expect(getJsHelperList().getObject(0, { 0: "Ada" })).toEqual(["Ada"])
  })

  it("ignores inherited and function properties in JS helpers", () => {
    const helpers = getJsHelperList()
    const context = { callback: () => "value" }

    expect(helpers.get("toString", context)).toBeUndefined()
    expect(helpers.get("callback", context)).toBeUndefined()
    expect(helpers.getObject("toString", context)).toEqual({})
    expect(helpers.pluck([context], "toString")).toEqual([])
    expect(helpers.pick(["toString", "callback"], context)).toEqual({})
  })
})
