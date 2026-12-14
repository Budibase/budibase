// @vitest-environment jsdom

import { vi } from "vitest"
import {
  componentAttributes,
  getClassNames,
  getCustomId,
  preserveAnchorOnRoute,
} from "./componentAttributes"

describe("component attributes", () => {
  it("normalises whitespace and duplicate custom classes", () => {
    expect(getClassNames("  tour-step, primary\ttour-step ")).toEqual([
      "tour-step",
      "primary",
    ])
  })

  it("ensures valid HTML IDs", () => {
    expect(getCustomId(" welcome ")).toBe("welcome")
    expect(getCustomId("not a selector")).toBeUndefined()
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

  it("applies classes to every rendered root and the ID to the first", () => {
    const host = document.createElement("div")
    const first = document.createElement("div")
    const second = document.createElement("button")
    host.append(first, second)

    componentAttributes(host, {
      classes: "tour-step",
      id: "welcome-action",
    })

    expect(first.classList.contains("tour-step")).toBe(true)
    expect(second.classList.contains("tour-step")).toBe(true)
    expect(first.id).toBe("welcome-action")
    expect(second.id).toBe("")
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

  it("does not leave an empty ID attribute after cleanup", () => {
    const host = document.createElement("div")
    const component = document.createElement("div")
    host.append(component)
    const action = componentAttributes(host, { id: "welcome" })

    action.destroy()

    expect(component.hasAttribute("id")).toBe(false)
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

  it("revisits #welcome-message when the app renders its anchor after opening", async () => {
    const replace = vi.fn(() => document.getElementById("welcome-message"))
    const view = vi.spyOn(document, "defaultView", "get").mockReturnValue({
      location: { hash: "#welcome-message", replace },
    })
    const host = document.createElement("div")
    document.body.append(host)
    const action = componentAttributes(host, { id: "welcome-message" })

    try {
      const button = document.createElement("button")
      host.append(button)
      await Promise.resolve()

      expect(replace).toHaveBeenCalledExactlyOnceWith("#welcome-message")
      expect(replace).toHaveReturnedWith(button)
    } finally {
      action.destroy()
      host.remove()
      view.mockRestore()
    }
  })

  it("scrolls to the anchor after falling back to a named screen", () => {
    const route = preserveAnchorOnRoute({
      route: "/dashboard",
      hash: "#welcome-message",
    })
    const replace = vi.fn()
    const view = vi.spyOn(document, "defaultView", "get").mockReturnValue({
      location: { hash: `#${route}`, replace },
    })
    const host = document.createElement("div")
    const button = document.createElement("button")
    button.scrollIntoView = vi.fn()
    host.append(button)
    document.body.append(host)
    const action = componentAttributes(host, { id: "welcome-message" })

    try {
      expect(button.scrollIntoView).toHaveBeenCalledOnce()
      expect(replace).not.toHaveBeenCalled()
    } finally {
      action.destroy()
      host.remove()
      view.mockRestore()
    }
  })

  it("preserves the anchor if route fallback runs again", () => {
    const route = preserveAnchorOnRoute({
      route: "/dashboard",
      hash: "#welcome-message",
    })

    expect(
      preserveAnchorOnRoute({ route: "/dashboard", hash: `#${route}` })
    ).toBe(route)
  })

  it("restores selectors overwritten by a component render", async () => {
    const host = document.createElement("div")
    const component = document.createElement("div")
    host.append(component)
    const action = componentAttributes(host, {
      classes: "tour-step",
      id: "welcome",
    })

    component.className = "dynamic"
    component.id = "dynamic-id"
    await Promise.resolve()

    expect(component.classList.contains("dynamic")).toBe(true)
    expect(component.classList.contains("tour-step")).toBe(true)
    expect(component.id).toBe("welcome")
    action.destroy()
    expect(component.id).toBe("dynamic-id")
  })
})
