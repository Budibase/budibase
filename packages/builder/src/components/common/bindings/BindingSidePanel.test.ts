import { fireEvent, render, screen } from "@testing-library/svelte"
import { describe, expect, it, vi } from "vitest"
import { BindingMode } from "@budibase/types"

const helperExample = vi.hoisted(() => "<strong>Example</strong>")

vi.mock("@/constants/completions", () => ({
  handlebarsCompletions: () => [
    {
      label: "Example helper",
      displayText: "Example helper",
      description: "An example helper",
      example: helperExample,
    },
  ],
}))

vi.mock("@budibase/bbui", async () => {
  const { default: Button } = await import("../tests/MockButton.svelte")
  const { default: Input } = await import("../tests/MockInput.svelte")
  const { default: Layout } = await import("@/test/mocks/MockLayout.svelte")
  const { default: Popover } = await import("./MockPopover.test.svelte")

  return {
    Body: Layout,
    Button,
    Icon: Button,
    Input,
    Layout,
    Popover,
    Tag: Layout,
    Tags: Layout,
  }
})

vi.mock("@/stores/portal", async () => {
  const { readable } = await import("svelte/store")
  return { licensing: readable({ isFreePlan: false }) }
})

vi.mock("./SnippetDrawer.svelte", async () => {
  const { default: MockDrawer } = await import("../tests/MockDrawer.svelte")
  return { default: MockDrawer }
})

vi.mock("../CodeEditor/CodeEditor.svelte", async () => {
  const { default: MockLayout } = await import("@/test/mocks/MockLayout.svelte")
  return { default: MockLayout }
})

vi.mock("@/pages/builder/_components/UpgradeButton.svelte", async () => {
  const { default: MockLayout } = await import("@/test/mocks/MockLayout.svelte")
  return { default: MockLayout }
})

import BindingSidePanel from "./BindingSidePanel.svelte"

describe("BindingSidePanel", () => {
  it("shows helper markup as text in the hover preview", async () => {
    const { container } = render(BindingSidePanel, {
      props: { bindings: undefined },
    })

    await fireEvent.click(container.querySelector(".header button")!)
    await fireEvent.input(screen.getByRole("textbox"), {
      target: { value: "Example helper" },
    })
    await fireEvent.mouseEnter(
      screen.getByText("Example helper").closest("li")!
    )

    const preview = screen.getByTestId("popover").querySelector("pre")
    expect(preview).toHaveTextContent(helperExample)
  })

  it.each([
    { mode: BindingMode.Text, allowSnippets: true },
    { mode: BindingMode.JavaScript, allowSnippets: false },
  ])("hides snippets in search with %o", async ({ mode, allowSnippets }) => {
    const { container } = render(BindingSidePanel, {
      props: {
        bindings: undefined,
        snippets: [{ name: "Example snippet", code: "return 1" }],
        mode,
        allowSnippets,
      },
    })

    await fireEvent.click(container.querySelector(".header button")!)
    await fireEvent.input(screen.getByRole("textbox"), {
      target: { value: "Example snippet" },
    })

    expect(screen.queryByText("Example snippet")).not.toBeInTheDocument()
  })

  it("adds a matching snippet from JavaScript search", async () => {
    const snippet = { name: "Example snippet", code: "return 1" }
    const addSnippet = vi.fn()
    const { container } = render(BindingSidePanel, {
      props: {
        bindings: undefined,
        snippets: [snippet],
        mode: BindingMode.JavaScript,
        addSnippet,
      },
    })

    await fireEvent.click(container.querySelector(".header button")!)
    await fireEvent.input(screen.getByRole("textbox"), {
      target: { value: snippet.name },
    })
    await fireEvent.click(screen.getByText(snippet.name))

    expect(addSnippet).toHaveBeenCalledWith(snippet)
  })
})
