import { afterEach, describe, expect, it, vi } from "vitest"
import { getLocaleStartDayOfWeek } from "./utils"

describe("getLocaleStartDayOfWeek", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("uses the locale's first day of the week", () => {
    expect(getLocaleStartDayOfWeek(["en-US"])).toBe("Sunday")
    expect(getLocaleStartDayOfWeek(["en-GB"])).toBe("Monday")
    expect(getLocaleStartDayOfWeek(["ar-AF"])).toBe("Saturday")
    expect(getLocaleStartDayOfWeek(["dv-MV"])).toBe("Friday")
  })

  it("normalizes locale separators", () => {
    expect(getLocaleStartDayOfWeek(["en_US"])).toBe("Sunday")
  })

  it("uses the browser's preferred locales by default", () => {
    vi.stubGlobal("navigator", {
      language: "en-US",
      languages: ["en-US"],
    })

    expect(getLocaleStartDayOfWeek()).toBe("Sunday")
  })

  it("uses the next valid locale", () => {
    expect(getLocaleStartDayOfWeek(["invalid--locale", "en-US"])).toBe("Sunday")
  })

  it("uses region data when locale week information is unavailable", () => {
    const { Locale } = Intl
    vi.stubGlobal("Intl", {
      Locale: class {
        readonly region?: string
        readonly maximize: () => Intl.Locale

        constructor(code: string) {
          const locale = new Locale(code)
          this.region = locale.region
          this.maximize = () => locale.maximize()
        }
      },
    })

    expect(getLocaleStartDayOfWeek(["en"])).toBe("Sunday")
    expect(getLocaleStartDayOfWeek(["en-US"])).toBe("Sunday")
    expect(getLocaleStartDayOfWeek(["ar-AF"])).toBe("Saturday")
    expect(getLocaleStartDayOfWeek(["dv-MV"])).toBe("Friday")
    expect(getLocaleStartDayOfWeek(["en-GB"])).toBe("Monday")
  })

  it("falls back to Monday without supported locale metadata", () => {
    expect(getLocaleStartDayOfWeek([])).toBe("Monday")
    expect(getLocaleStartDayOfWeek(["invalid--locale"])).toBe("Monday")
  })
})
