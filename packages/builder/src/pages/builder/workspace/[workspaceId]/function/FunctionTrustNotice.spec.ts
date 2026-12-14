import { fireEvent, render, screen } from "@testing-library/svelte"
import { describe, expect, it } from "vitest"
import FunctionTrustNotice from "./FunctionTrustNotice.svelte"

describe("Function trusted author warning", () => {
  it("keeps safety guidance collapsed until requested", async () => {
    render(FunctionTrustNotice)
    const warning = screen.getByLabelText(
      "Functions alpha trusted author warning"
    )
    expect(warning).not.toBeVisible()

    await fireEvent.click(screen.getByText("Function safety"))

    expect(warning).toBeVisible()
    expect(warning).toHaveTextContent(
      "application credentials and network access"
    )
    expect(warning).toHaveTextContent(
      "An isolate escape could expose credentials"
    )
    expect(warning).toHaveTextContent("native crash could stop the worker")
    expect(warning).toHaveTextContent("self-hosted only")
    expect(warning).toHaveTextContent("trusted JavaScript authors")
  })
})
