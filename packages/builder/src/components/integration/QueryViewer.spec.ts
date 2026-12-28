import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/svelte"
import { debounce } from "lodash"
import type { Editor } from "codemirror"
import { writable } from "svelte/store"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import QueryViewer from "./QueryViewer.svelte"

vi.mock("@/stores/portal", () => ({ themeStore: writable({ theme: "light" }) }))
vi.mock("@roxi/routify", () => ({ goto: writable(vi.fn()) }))
vi.mock("@/stores/builder", () => ({
  datasources: writable({ list: [{ _id: "db", source: "test" }] }),
  integrations: writable({
    test: {
      query: {
        read: { type: "sql" },
        create: { type: "fields" },
        delete: { type: "json" },
      },
    },
  }),
  queries: {},
}))
vi.mock("@/helpers", () => ({ capitalise: (name: string) => name }))
vi.mock("@/constants/backend", () => ({ IntegrationTypes: {} }))
vi.mock("@budibase/frontend-core", () => ({ Utils: { debounce } }))
const mockComponent = vi.hoisted(
  () => () => import("@/test/mocks/MockComponent.svelte")
)
vi.mock("./AccessLevelSelect.svelte", mockComponent)
vi.mock("./QueryViewerSidePanel/index.svelte", mockComponent)
vi.mock("./QueryViewerBindingBuilder.svelte", mockComponent)
vi.mock("./ExtraQueryConfig.svelte", mockComponent)
vi.mock("./QueryViewerSavePromptModal.svelte", mockComponent)
vi.mock("./ConnectedQueryUsage.svelte", mockComponent)
vi.mock("./QueryFieldsBuilder.svelte", mockComponent)

interface EditorElement extends HTMLElement {
  CodeMirror: Editor
}

const editorIn = (container: HTMLElement) =>
  waitFor(() => {
    const editor =
      container.querySelector<EditorElement>(".CodeMirror")?.CodeMirror
    if (!editor) throw new Error("Editor has not mounted")
    return editor
  })

const expandButtons = () =>
  screen.getAllByRole("button", { name: "arrows-out" })
const expand = async (button: HTMLElement) => {
  button.focus()
  await fireEvent.click(button)
  return editorIn(await screen.findByRole("dialog"))
}

const close = async () => {
  await fireEvent.keyDown(document, { key: "Escape" })
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
}

describe("QueryViewer pop-out editors", () => {
  beforeEach(async () => {
    vi.useFakeTimers()
    // CodeMirror measures text with Range methods missing from jsdom.
    Range.prototype.getBoundingClientRect = () =>
      document.body.getBoundingClientRect()
    Range.prototype.getClientRects = () => document.body.getClientRects()
    const portal = document.createElement("div")
    portal.className = "modal-container spectrum"
    document.body.appendChild(portal)
    render(QueryViewer, {
      query: {
        name: "Orders",
        datasourceId: "db",
        parameters: [],
        fields: { sql: "SELECT 1\nFROM orders" },
        queryVerb: "read",
        transformer: "return data",
        schema: {},
        readable: true,
      },
    })
    // QueryEditor defers CodeMirror creation and its first refresh.
    await vi.advanceTimersByTimeAsync(100)
    vi.useRealTimers()
  })

  afterEach(() => {
    cleanup()
    document.querySelector(".modal-container")?.remove()
    Reflect.deleteProperty(Range.prototype, "getBoundingClientRect")
    Reflect.deleteProperty(Range.prototype, "getClientRects")
  })

  it("preserves the inline cursor and undo history when closed unchanged", async () => {
    const inline = await editorIn(document.body)
    inline.replaceRange("2", { line: 0, ch: 7 }, { line: 0, ch: 8 })
    inline.setCursor(1, 4)
    await expand(expandButtons()[0])
    await close()
    expect(inline.getCursor()).toMatchObject({ line: 1, ch: 4 })
    inline.undo()
    expect(inline.getValue()).toBe("SELECT 1\nFROM orders")
  })

  it("syncs edited SQL and restores focus to the expand button", async () => {
    const inline = await editorIn(document.body)
    inline.setSelection({ line: 1, ch: 5 }, { line: 1, ch: 11 })
    const button = expandButtons()[0]
    const expanded = await expand(button)
    expanded.replaceRange("2", { line: 0, ch: 7 }, { line: 0, ch: 8 })
    await close()
    expect(inline.getValue()).toBe("SELECT 2\nFROM orders")
    expect(inline.getSelection()).toBe("orders")
    expect(button).toHaveFocus()
  })

  it.each([0, 1])("focuses expanded editor %i", async index => {
    const editor = await expand(expandButtons()[index])
    expect(editor.getInputField()).toHaveFocus()
  })

  it("hides the query expand button for field-based functions", async () => {
    await fireEvent.click(screen.getByText("read"))
    await fireEvent.click(await screen.findByText("create"))
    expect(expandButtons()).toHaveLength(1)
  })

  it("shows the expand button when switching from fields to JSON", async () => {
    await fireEvent.click(screen.getByText("read"))
    await fireEvent.click(await screen.findByText("create"))
    await fireEvent.click(screen.getByText("create"))
    await fireEvent.click(await screen.findByText("delete"))
    await expand(expandButtons()[0])
    expect(screen.getByText("Edit query")).toBeInTheDocument()
  })
})
