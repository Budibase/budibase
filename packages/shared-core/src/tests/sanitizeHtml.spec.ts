import { sanitizeHtmlString } from "../sanitizeHtml"

describe("sanitizeHtmlString", () => {
  it("keeps highlight markup", () => {
    expect(sanitizeHtmlString("<mark>highlighted</mark>")).toEqual(
      "<mark>highlighted</mark>"
    )
  })

  it("removes script tags", () => {
    expect(
      sanitizeHtmlString("<mark>a</mark><script>alert(1)</script>")
    ).toEqual("<mark>a</mark>")
  })
})
