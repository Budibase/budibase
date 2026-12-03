import { encodeJSBinding, processStringSync } from "@budibase/string-templates"

describe("UUID bindings in the browser bundle", () => {
  it.each(["{{ uuid }}", encodeJSBinding("return helpers.uuid()")])(
    "evaluates %s to a version 4 UUID",
    binding => {
      expect(processStringSync(binding, {})).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
      )
    }
  )
})
