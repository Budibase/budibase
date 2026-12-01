// @vitest-environment jsdom

import { componentAttributes, getClassNames } from "./componentAttributes"

describe("component attributes", () => {
  it("normalises whitespace and duplicate custom classes", () => {
    expect(getClassNames("  tour-step, primary\ttour-step ")).toEqual([
      "tour-step",
      "primary",
    ])
  })

  it("applies selectors to the rendered component root", () => {
    const host = document.createElement("div")
    const component = document.createElement("button")
    component.className = "existing"
    host.append(component)

    componentAttributes(host, {
      classes: "tour-step primary",
      id: "welcome-action",
    })

    expect(component.classList.contains("existing")).toBe(true)
    expect(component.classList.contains("tour-step")).toBe(true)
    expect(component.classList.contains("primary")).toBe(true)
    expect(component.id).toBe("welcome-action")
    expect(host.id).toBe("")
  })

  it("does not change a component when selectors are unset", () => {
    const host = document.createElement("div")
    const component = document.createElement("div")
    component.className = "existing"
    component.id = "existing-id"
    host.append(component)

    componentAttributes(host, {})

    expect(component.className).toBe("existing")
    expect(component.id).toBe("existing-id")
  })

  it("does not apply IDs containing whitespace", () => {
    const host = document.createElement("div")
    const component = document.createElement("div")
    host.append(component)

    componentAttributes(host, { id: "not a selector" })

    expect(component.id).toBe("")
  })

  it("restores previously managed attributes when updated or destroyed", () => {
    const host = document.createElement("div")
    const component = document.createElement("div")
    component.id = "existing-id"
    host.append(component)
    const action = componentAttributes(host, {
      classes: "first",
      id: "tour-step",
    })

    action.update({ classes: "second" })
    expect(component.classList.contains("first")).toBe(false)
    expect(component.classList.contains("second")).toBe(true)
    expect(component.id).toBe("existing-id")

    action.destroy()
    expect(component.classList.contains("second")).toBe(false)
    expect(component.id).toBe("existing-id")
  })

  it("applies selectors when the rendered root is replaced", async () => {
    const host = document.createElement("div")
    host.append(document.createElement("div"))
    const action = componentAttributes(host, {
      classes: "tour-step",
      id: "welcome",
    })
    const replacement = document.createElement("button")

    host.replaceChildren(replacement)
    await Promise.resolve()

    expect(replacement.classList.contains("tour-step")).toBe(true)
    expect(replacement.id).toBe("welcome")
    action.destroy()
  })
})
