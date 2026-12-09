import { get } from "svelte/store"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { ComponentDefinition, Screen } from "@budibase/types"
import { screenComponentErrorList } from "./screenComponent"

const stores = vi.hoisted(() => {
  // Each get() re-subscribes, so the derived store always reads the latest value
  const mockStore = <T>(initial: T) => {
    let value = initial
    return {
      set: (next: T) => {
        value = next
      },
      subscribe: (run: (value: T) => void) => {
        run(value)
        return () => {}
      },
    }
  }
  return {
    selectedScreen: mockStore<Screen | undefined>(undefined),
    componentStore: mockStore<{
      components: Record<string, ComponentDefinition>
    }>({ components: {} }),
    list: mockStore({ list: [] }),
  }
})

vi.mock("./screens", () => ({ selectedScreen: stores.selectedScreen }))
vi.mock("./components", () => ({ componentStore: stores.componentStore }))
vi.mock("./tables", () => ({ tables: stores.list }))
vi.mock("./views", () => ({ views: stores.list }))
vi.mock("./viewsV2", () => ({ viewsV2: stores.list }))
vi.mock("./queries", () => ({ queries: stores.list }))
vi.mock("@/dataBinding", () => ({ getBindableProperties: vi.fn() }))
vi.mock("@/helpers", () => ({ bindings: {} }))
vi.mock("@/helpers/components", () => ({ findAllComponents: vi.fn() }))

const pluginDefinition: ComponentDefinition = {
  component: "plugin/my-plugin",
  name: "My plugin",
  icon: "Text",
  settings: [],
  legalDirectChildren: [],
  illegalChildren: [],
}

const screenWithPlugin = (): Screen => ({
  _id: "screen_1",
  workspaceAppId: "workspace_app_1",
  routing: { route: "/", roleId: "BASIC" },
  props: {
    _id: "container_1",
    _instanceName: "Blank screen",
    _styles: {},
    _component: "@budibase/standard-components/container",
    _children: [
      {
        _id: "plugin_1",
        _instanceName: "New My plugin",
        _styles: {},
        _component: "plugin/my-plugin",
      },
    ],
  },
})

describe("screenComponentErrorList", () => {
  beforeEach(() => {
    stores.selectedScreen.set(screenWithPlugin())
  })

  it("reports a plugin component whose plugin isn't installed", () => {
    stores.componentStore.set({ components: {} })

    expect(get(screenComponentErrorList)).toEqual([
      {
        componentId: "plugin_1",
        message: "The <mark>my-plugin</mark> plugin isn't installed",
        errorType: "missing-plugin",
      },
    ])
  })

  it("reports nothing for a plugin component whose plugin is installed", () => {
    stores.componentStore.set({
      components: { "plugin/my-plugin": pluginDefinition },
    })

    expect(get(screenComponentErrorList)).toEqual([])
  })
})
