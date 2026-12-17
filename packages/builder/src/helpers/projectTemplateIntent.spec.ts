import { afterEach, describe, expect, it, vi } from "vitest"
import { auth } from "@/stores/portal/auth"
import { notifications } from "@budibase/bbui"
import { Constants, CookieUtils } from "@budibase/frontend-core"

vi.mock("@/stores/portal/auth", () => ({ auth: { setInitInfo: vi.fn() } }))
vi.mock("@budibase/bbui", () => ({
  notifications: { error: vi.fn() },
  Helpers: { uuid: () => "session-id" },
}))
import {
  createBuilderInitialiser,
  initialiseBuilderWithTemplateIntent,
  readProjectTemplateUrlIntent,
  removeProjectTemplateFromUrl,
} from "./projectTemplateIntent"

describe("Project template URL intents", () => {
  it("reads an allow-listed Project template key", () => {
    expect(
      readProjectTemplateUrlIntent(
        "?template=project%2Fexpense-approval&utm_source=website"
      )
    ).toEqual({
      present: true,
      intent: {
        templateKey: "project/expense-approval",
      },
    })
  })

  it("accepts a Project template key with a 160-character slug", () => {
    const key = `project/${"a".repeat(160)}`
    expect(readProjectTemplateUrlIntent(`?template=${key}`)).toEqual({
      present: true,
      intent: { templateKey: key },
    })
  })

  it.each([
    "?template=https%3A%2F%2Fexample.com%2Ftemplate.tar.gz",
    "?template=../project/expense-approval",
    "?template=app/expense-approval",
    "?template=project/ExpenseApproval",
    "?template=",
    `?template=project/${"a".repeat(161)}`,
  ])("rejects an invalid or legacy template key: %s", search => {
    expect(readProjectTemplateUrlIntent(search)).toEqual({
      present: true,
    })
  })

  it("distinguishes a URL without a template intent", () => {
    expect(readProjectTemplateUrlIntent("?utm_source=website")).toEqual({
      present: false,
    })
  })

  it("removes only the consumed template parameter", () => {
    expect(
      removeProjectTemplateFromUrl({
        pathname: "/builder",
        search: "?template=project%2Fexpense-approval&utm_source=website",
      })
    ).toBe("/builder?utm_source=website")
  })
})

describe("builder initialization with a template link", () => {
  afterEach(() => {
    vi.resetAllMocks()
    CookieUtils.removeCookie(Constants.Cookies.ReturnUrl)
    window.history.replaceState({}, "", "/")
  })

  it("shares the initial template save across mount and authentication", async () => {
    window.history.replaceState({}, "", "/builder?template=project%2Fsupport")
    let finishSave!: () => void
    vi.mocked(auth.setInitInfo).mockImplementationOnce(
      () =>
        new Promise(resolve => {
          finishSave = () => resolve({})
        })
    )
    const initialise = vi.fn(async () => {})
    const start = createBuilderInitialiser(initialise)
    const mount = start()
    const authentication = start()

    expect(initialise).not.toHaveBeenCalled()
    finishSave()
    await Promise.all([mount, authentication])
    expect(auth.setInitInfo).toHaveBeenCalledOnce()
    expect(initialise).toHaveBeenCalledOnce()

    await start()
    expect(initialise).toHaveBeenCalledTimes(2)
  })

  it("clears an older return destination before initializing a valid template link", async () => {
    CookieUtils.setCookie(
      Constants.Cookies.ReturnUrl,
      "/builder/workspace/app_dev_previous/automations"
    )
    window.history.replaceState({}, "", "/builder?template=project%2Fsupport")
    let returnUrl: string | undefined

    await initialiseBuilderWithTemplateIntent({
      initialise: async () => {
        returnUrl = CookieUtils.getCookie(Constants.Cookies.ReturnUrl)
      },
    })

    expect(returnUrl).toBeUndefined()
    expect(window.location.pathname).toBe("/builder")
    expect(auth.setInitInfo).toHaveBeenCalledWith({
      projectTemplate: { templateKey: "project/support" },
    })
  })

  it.each(["", "?template=invalid"])(
    "preserves the return destination without a valid template link: %s",
    async search => {
      const returnUrl = "/builder/workspace/app_dev_previous/automations"
      CookieUtils.setCookie(Constants.Cookies.ReturnUrl, returnUrl)
      window.history.replaceState({}, "", `/builder${search}`)

      await initialiseBuilderWithTemplateIntent({
        initialise: async () => {},
      })

      expect(CookieUtils.getCookie(Constants.Cookies.ReturnUrl)).toBe(returnUrl)
    }
  )

  it("initializes normally without changing a saved intent when no template is present", async () => {
    window.history.replaceState({}, "", "/builder?utm_source=website")
    const initialise = vi.fn(async () => {})

    await initialiseBuilderWithTemplateIntent({ initialise })

    expect(auth.setInitInfo).not.toHaveBeenCalled()
    expect(notifications.error).not.toHaveBeenCalled()
    expect(initialise).toHaveBeenCalledOnce()
  })

  it("keeps a failed pre-login save recoverable and resumes login on retry", async () => {
    const returnUrl = "/builder/workspace/app_dev_previous/automations"
    CookieUtils.setCookie(Constants.Cookies.ReturnUrl, returnUrl)
    window.history.replaceState(
      {},
      "",
      "/builder?template=project%2Fsupport&utm_source=website"
    )
    const initialise = vi.fn(async () => {
      window.history.replaceState({}, "", "/builder/auth/login")
    })
    vi.mocked(auth.setInitInfo)
      .mockRejectedValueOnce(new Error("unavailable"))
      .mockResolvedValueOnce({
        projectTemplate: { templateKey: "project/support" },
      })

    await expect(
      initialiseBuilderWithTemplateIntent({ initialise })
    ).rejects.toThrow("Unable to preserve the Project template link")
    expect(window.location.search).toBe(
      "?template=project%2Fsupport&utm_source=website"
    )
    expect(initialise).not.toHaveBeenCalled()
    expect(CookieUtils.getCookie(Constants.Cookies.ReturnUrl)).toBe(returnUrl)

    await initialiseBuilderWithTemplateIntent({ initialise })

    expect(auth.setInitInfo).toHaveBeenLastCalledWith({
      projectTemplate: { templateKey: "project/support" },
    })
    expect(window.location.pathname).toBe("/builder/auth/login")
    expect(initialise).toHaveBeenCalledOnce()
    expect(CookieUtils.getCookie(Constants.Cookies.ReturnUrl)).toBeUndefined()
  })

  it("preserves the query and destination hash when consuming a template link", async () => {
    window.history.replaceState(
      {},
      "",
      "/builder?template=project%2Fsupport&utm_source=website#destination"
    )
    const initialise = vi.fn(async () => {})

    await initialiseBuilderWithTemplateIntent({ initialise })

    expect(window.location.href).toContain(
      "/builder?utm_source=website#destination"
    )
    expect(initialise).toHaveBeenCalledOnce()
  })

  it("explains a failed stale-intent clear and retries before initialization", async () => {
    window.history.replaceState({}, "", "/builder?template=invalid#destination")
    vi.mocked(auth.setInitInfo)
      .mockRejectedValueOnce(new Error("unavailable"))
      .mockResolvedValueOnce({})
    const initialise = vi.fn(async () => {})

    await expect(
      initialiseBuilderWithTemplateIntent({ initialise })
    ).rejects.toThrow("Unable to clear the previous Project template link")
    expect(initialise).not.toHaveBeenCalled()
    expect(window.location.search).toBe("?template=invalid")

    await initialiseBuilderWithTemplateIntent({ initialise })

    expect(auth.setInitInfo).toHaveBeenLastCalledWith({})
    expect(window.location.search).toBe("")
    expect(window.location.hash).toBe("#destination")
    expect(notifications.error).toHaveBeenCalledWith(
      "This Project template link is invalid."
    )
    expect(initialise).toHaveBeenCalledOnce()
  })
})
