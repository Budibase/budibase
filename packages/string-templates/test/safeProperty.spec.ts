import { getJsHelperList, makePropSafe, processString } from "../src"

describe("template property helpers", () => {
  it.each([undefined, null, "invalid"])(
    "returns an empty string when the JS pluck collection is %s",
    collection => {
      expect(getJsHelperList().pluck(collection, "name")).toBe("")
    }
  )

  it("returns an empty array when the JS pluck collection is an empty array", () => {
    expect(getJsHelperList().pluck([], "name")).toEqual([])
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

  it("handles a long malformed bracket path", () => {
    const path = "\\[".repeat(10_000)
    const row = { name: "Ada" }
    const helpers = getJsHelperList()

    expect(helpers.get(path, row)).toBeUndefined()
    expect(helpers.pluck([row], path)).toEqual([])
    expect(helpers.getObject(path, row)).toEqual({})
    expect(helpers.pick(path, row)).toEqual({})
  })

  it.each([".profile", "profile.", "profile..name"])(
    "treats the malformed path %s as missing",
    async path => {
      const user = { profile: { name: "Ada" }, [path]: "column" }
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

  it.each([{ "a.b": "column" }, { "a.b": "column", a: { b: "nested" } }])(
    "prefers the literal column for get and pluck on %j",
    async row => {
      const output = await processString(
        '{{get "a.b" row}}|{{pluck rows "a.b"}}',
        { row, rows: [row] }
      )
      expect(output).toBe("column|column")
    }
  )

  it("keeps nested precedence for getObject and pick", () => {
    const row = { "a.b": "column", a: { b: "nested" } }
    const helpers = getJsHelperList()
    expect(helpers.getObject("a.b", row)).toEqual({ b: "nested" })
    expect(helpers.pick("a.b", row)).toEqual({ b: "nested" })
  })

  it("preserves scalar entries when plucking from a mixed collection", () => {
    const values = [{ name: "Ada" }, false, 0, "text", null, {}]
    expect(getJsHelperList().pluck(values, "name")).toEqual([
      "Ada",
      false,
      0,
      "text",
      null,
    ])
  })

  it("projects the length of a string column", () => {
    expect(getJsHelperList().getObject("name.length", { name: "Ada" })).toEqual(
      { length: 3 }
    )
  })

  it("finds a dotted column nested inside a row", () => {
    const context = { row: { "a.b": { c: "column" } } }
    expect(getJsHelperList().get("row.a.b.c", context)).toBe("column")
  })

  it("reads an escaped dot in a column name", () => {
    const row = { a: { b: "nested" }, "a.b": "column" }
    expect(getJsHelperList().get("a\\.b", row)).toBe("column")
  })

  it("accepts an array of path segments in get and pluck", () => {
    const row = { "a.b": "column", a: [{ name: "nested" }] }
    const path = ["a", 0, "name"]
    const helpers = getJsHelperList()
    expect(helpers.get(path, row)).toBe("nested")
    expect(helpers.pluck([row], path)).toEqual(["nested"])
  })

  it.each([false, 0, "", null, undefined])(
    "omits %j from getObject and takes the inverse pick branch",
    async value => {
      const output = await processString(
        '{{getObject "enabled" row}}|{{#pick "enabled" row}}picked{{else}}missing{{/pick}}',
        { row: { enabled: value } }
      )
      expect(output).toBe("{}|missing")
    }
  )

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

  it.each([0, "", null, undefined, false])(
    "returns the row for a falsy getObject selector %p",
    async path => {
      const row = { "0": "first", name: "Ada" }
      expect(getJsHelperList().getObject(path, row)).toEqual(row)
      expect(await processString("{{getObject path row}}", { path, row })).toBe(
        JSON.stringify(row)
      )
    }
  )

  it("uses string zero as a column selector", () => {
    expect(getJsHelperList().getObject("0", { 0: "Ada" })).toEqual(["Ada"])
  })

  it.each([true, {}])(
    "returns an empty object for an invalid getObject selector %p",
    path => {
      expect(getJsHelperList().getObject(path, { name: "Ada" })).toEqual({})
    }
  )

  it("copies only own data fields when selecting the row or merging a hash", () => {
    const read = jest.fn()
    const row = Object.defineProperty(
      { name: "Ada", callback: read },
      "computed",
      {
        enumerable: true,
        get: read,
      }
    )
    const helpers = getJsHelperList()
    expect(helpers.getObject(undefined, row)).toEqual({ name: "Ada" })
    expect(helpers.pick("hash", { hash: row })).toEqual({ name: "Ada" })
    expect(read).not.toHaveBeenCalled()
  })

  it("handles a missing Handlebars context when selecting a whole row", async () => {
    expect(
      await processString(
        "{{get absent}}|{{getObject absent}}|{{pick fields}}",
        { fields: [0] }
      )
    ).toBe("|{}|{}")
  })

  it("returns row data for a missing get selector", () => {
    const row = { name: "Ada" }
    expect(getJsHelperList().get(undefined, row)).toEqual(row)
  })

  it.each(["Amount [USD]", "Amount [USD", "Amount USD]"])(
    "reads the literal column %s inside a nested row",
    async column => {
      const row = { [column]: 42, "Amount ": { USD: 7 } }
      const path = "row." + column
      const output = await processString(
        "{{get path data}}|{{pluck records path}}",
        {
          path,
          data: { row },
          records: [{ row }],
        }
      )
      expect(output).toBe("42|42")
    }
  )

  it("merges the fields of an object named hash in pick", async () => {
    const row = { name: "Ada", hash: { label: "ok" } }
    const fields = ["name", "hash"]
    expect(getJsHelperList().pick(fields, row)).toEqual({
      name: "Ada",
      label: "ok",
    })
    expect(
      await processString("{{#pick fields row}}{{label}}{{/pick}}", {
        fields,
        row,
      })
    ).toBe("ok")
  })

  it("preserves the array result for a signed numeric column name", () => {
    expect(getJsHelperList().getObject("-1", { "-1": "Ada" })).toEqual(["Ada"])
  })

  it("picks named fields alongside a numeric field", () => {
    const row = { 0: "first", name: "Ada" }
    expect(getJsHelperList().pick(["0", "name"], row)).toEqual({ name: "Ada" })
  })

  it("skips a dotted column defined by a getter", () => {
    const read = jest.fn(() => "column")
    const row = Object.defineProperty({ a: { b: "nested" } }, "a.b", {
      get: read,
    })
    expect(getJsHelperList().get("a.b", row)).toBeUndefined()
    expect(read).not.toHaveBeenCalled()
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
