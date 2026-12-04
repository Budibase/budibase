import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/svelte"
import type { FunctionResponse } from "@budibase/types"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { writable } from "svelte/store"
import MockComponent from "@/test/mocks/MockComponent.svelte"
import MockFunctionTopBar from "@/test/mocks/MockFunctionTopBar.svelte"
import MockFunctionButton from "@/test/mocks/MockFunctionButton.svelte"

const mocks = vi.hoisted(() => {
  const { writable } = require("svelte/store")
  return {
    params: writable({ workspaceId: "app_dev_one", functionId: "function-a" }),
    available: writable(false),
    auth: writable({ user: { builder: { global: true } } }),
    canManageFunctions: vi.fn().mockReturnValue(true),
    selectResource: vi.fn(),
    fetchOne: vi.fn(),
    save: vi.fn(),
    build: vi.fn(),
    notificationsSuccess: vi.fn(),
    fetchQueryCatalog: vi.fn().mockResolvedValue(undefined),
    compile: vi.fn().mockResolvedValue({ diagnostics: [] }),
  }
})

vi.mock("@roxi/routify", () => ({ params: mocks.params }))
vi.mock("@budibase/frontend-core", () => ({
  Utils: {
    debounce: (callback: (...args: never[]) => void) =>
      Object.assign(callback, { cancel: vi.fn() }),
  },
}))
vi.mock("@/stores/builder/functionsAvailability", () => ({
  functionsAvailable: mocks.available,
}))
vi.mock("@/stores/builder/functions", () => ({
  toCapabilityInputs: () => [],
  functionStore: Object.assign(
    writable({
      queryCatalog: [],
      catalogLoading: false,
    }),
    {
      fetchOne: mocks.fetchOne,
      save: mocks.save,
      build: mocks.build,
      fetchQueryCatalog: mocks.fetchQueryCatalog,
      compile: mocks.compile,
    }
  ),
}))
vi.mock("@/stores/portal", () => ({ auth: mocks.auth }))
vi.mock("../permissions", () => ({
  canManageFunctions: mocks.canManageFunctions,
}))
vi.mock("@/stores/builder", () => ({
  builderStore: { selectResource: mocks.selectResource },
}))
vi.mock("@budibase/bbui", async () => ({
  ...(await vi.importActual<typeof import("@budibase/bbui")>("@budibase/bbui")),
  Badge: MockComponent,
  Body: MockComponent,
  Button: MockFunctionButton,
  Heading: MockComponent,
  Helpers: { uuid: vi.fn().mockReturnValue("test-session") },
  ProgressCircle: MockComponent,
  Tab: MockComponent,
  Tabs: MockComponent,
  notifications: { success: mocks.notificationsSuccess, error: vi.fn() },
}))
vi.mock("@/components/common/TopBar.svelte", () => ({
  default: MockFunctionTopBar,
}))
vi.mock("../FunctionCodeEditor.svelte", async () => ({
  default: (await import("@/test/mocks/MockFunctionCodeEditor.svelte")).default,
}))
vi.mock("../FunctionLogs.svelte", () => ({ default: MockComponent }))
vi.mock("../FunctionQueryEditor.svelte", async () => ({
  default: (await import("@/test/mocks/MockFunctionQueryEditor.svelte"))
    .default,
}))
vi.mock("../FunctionLogs.svelte", () => ({ default: MockComponent }))
vi.mock("../FunctionTrustNotice.svelte", () => ({ default: MockComponent }))

import FunctionPage from "./index.svelte"

const createFunction = (id: string): FunctionResponse => ({
  _id: id,
  _rev: "1",
  name: id,
  appId: "workspace-a",
  source: "",
  capabilities: [],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  readiness: "build_required",
})

describe("Function editor route", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.save.mockReset()
    mocks.build.mockReset()
    mocks.fetchOne.mockReset()
    mocks.params.set({ workspaceId: "app_dev_one", functionId: "function-a" })
    mocks.available.set(false)
    mocks.canManageFunctions.mockReturnValue(true)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it("shows build success before returning to the disabled Build function button", async () => {
    const fn = createFunction("function-a")
    mocks.fetchOne.mockResolvedValue(fn)
    mocks.build.mockResolvedValue({ ...fn, readiness: "ready" })
    mocks.available.set(true)
    render(FunctionPage)

    const buildButton = await screen.findByRole("button", {
      name: "Build function",
    })
    vi.useFakeTimers()
    await fireEvent.click(buildButton)
    await act(() => vi.advanceTimersByTimeAsync(0))
    const success = screen.getByRole("button", { name: "Build succeeded" })
    expect(success).toBeDisabled()
    expect(success.closest(".code-actions")).toHaveClass("build-succeeded")
    expect(success.querySelector(".ph-fill.ph-check-circle")).toHaveAttribute(
      "aria-hidden",
      "true"
    )

    await act(() => vi.advanceTimersByTimeAsync(4000))
    expect(
      screen.getByRole("button", { name: "Build function" })
    ).toBeDisabled()
    expect(buildButton.closest(".code-actions")).not.toHaveClass(
      "build-succeeded"
    )
    expect(buildButton.querySelector(".ph-check-circle")).toBeNull()
  })

  it("shows a retry action after a failed build", async () => {
    const fn = createFunction("function-a")
    mocks.fetchOne.mockResolvedValue(fn)
    mocks.build.mockResolvedValue({ ...fn, readiness: "build_failed" })
    mocks.available.set(true)
    render(FunctionPage)

    const buildButton = await screen.findByRole("button", {
      name: "Build function",
    })
    vi.useFakeTimers()
    await fireEvent.click(buildButton)
    await act(() => vi.advanceTimersByTimeAsync(4000))

    expect(screen.getByRole("button", { name: "Retry build" })).toBeEnabled()
  })

  it("builds the saved revision when clicked before autosave starts", async () => {
    const fn = { ...createFunction("function-a"), readiness: "ready" as const }
    const savedFunction = {
      ...createFunction("function-a"),
      _rev: "2",
      source: "edited source",
    }
    mocks.fetchOne.mockResolvedValue(fn)
    mocks.save.mockResolvedValue(savedFunction)
    mocks.build.mockResolvedValue({ ...savedFunction, readiness: "ready" })
    mocks.available.set(true)
    render(FunctionPage)

    const editor = await screen.findByRole("textbox")
    expect(
      screen.getByRole("button", { name: "Build function" })
    ).toBeDisabled()
    vi.useFakeTimers()
    await fireEvent.input(editor, { target: { value: savedFunction.source } })
    const buildButton = screen.getByRole("button", { name: "Build function" })
    expect(buildButton).toBeEnabled()
    await fireEvent.click(buildButton)
    await act(() => vi.advanceTimersByTimeAsync(500))

    expect(mocks.save).toHaveBeenCalledExactlyOnceWith(
      fn,
      expect.objectContaining({ source: savedFunction.source })
    )
    expect(mocks.build).toHaveBeenCalledExactlyOnceWith(savedFunction)
  })

  it("shows the save error and lets the user retry without building stale code", async () => {
    const fn = createFunction("function-a")
    const savedFunction = { ...fn, _rev: "2", source: "edited source" }
    mocks.fetchOne.mockResolvedValue(fn)
    mocks.save
      .mockRejectedValueOnce(new Error("Save failed"))
      .mockResolvedValueOnce(savedFunction)
    mocks.build.mockResolvedValue({ ...savedFunction, readiness: "ready" })
    mocks.available.set(true)
    render(FunctionPage)

    const editor = await screen.findByRole("textbox")
    vi.useFakeTimers()
    await fireEvent.input(editor, { target: { value: savedFunction.source } })
    await fireEvent.click(
      screen.getByRole("button", { name: "Build function" })
    )
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(screen.getByRole("alert")).toHaveTextContent("Save failed")
    expect(mocks.build).not.toHaveBeenCalled()

    await fireEvent.click(
      screen.getByRole("button", { name: "Build function" })
    )
    await act(() => vi.advanceTimersByTimeAsync(0))

    expect(mocks.build).toHaveBeenCalledExactlyOnceWith(savedFunction)
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
  })

  it("does not start the build when the user switches Functions during its save", async () => {
    let resolveSave: (value: FunctionResponse) => void = () => undefined
    const pendingSave = new Promise<FunctionResponse>(resolve => {
      resolveSave = resolve
    })
    mocks.fetchOne.mockImplementation(async (id: string) => createFunction(id))
    mocks.save.mockReturnValueOnce(pendingSave)
    mocks.available.set(true)
    render(FunctionPage)

    const editor = await screen.findByRole("textbox")
    await fireEvent.input(editor, { target: { value: "A edited" } })
    await fireEvent.click(
      screen.getByRole("button", { name: "Build function" })
    )
    expect(screen.getByRole("button", { name: "Preparing..." })).toBeDisabled()

    mocks.params.set({ workspaceId: "app_dev_one", functionId: "function-b" })
    await waitFor(() =>
      expect(screen.getByTestId("function-name")).toHaveTextContent(
        "function-b"
      )
    )
    expect(screen.getByRole("button", { name: "Build function" })).toBeEnabled()
    await act(async () => {
      resolveSave({
        ...createFunction("function-a"),
        _rev: "2",
        source: "A edited",
      })
      await pendingSave
    })

    expect(mocks.build).not.toHaveBeenCalled()
    expect(screen.getByRole("button", { name: "Build function" })).toBeEnabled()
  })

  it("keeps the selected Function in view when a previous build finishes", async () => {
    let resolveBuild: (value: FunctionResponse) => void = () => undefined
    const pendingBuild = new Promise<FunctionResponse>(resolve => {
      resolveBuild = resolve
    })
    const functionA = createFunction("function-a")
    mocks.fetchOne.mockImplementation(async (id: string) => createFunction(id))
    mocks.build.mockReturnValueOnce(pendingBuild)
    mocks.available.set(true)
    render(FunctionPage)

    await fireEvent.click(
      await screen.findByRole("button", { name: "Build function" })
    )
    await waitFor(() => expect(mocks.build).toHaveBeenCalledWith(functionA))
    mocks.params.set({ workspaceId: "app_dev_one", functionId: "function-b" })
    await waitFor(() =>
      expect(screen.getByTestId("function-name")).toHaveTextContent(
        "function-b"
      )
    )
    await act(async () => {
      resolveBuild({ ...functionA, readiness: "ready" })
      await pendingBuild
    })

    expect(screen.getByTestId("function-name")).toHaveTextContent("function-b")
    expect(screen.getByRole("button", { name: "Build function" })).toBeEnabled()
    expect(screen.queryByText("Build succeeded")).not.toBeInTheDocument()
  })

  it("saves edits made during a build against the revision returned by the build", async () => {
    let resolveBuild: (value: FunctionResponse) => void = () => undefined
    const pendingBuild = new Promise<FunctionResponse>(resolve => {
      resolveBuild = resolve
    })
    const fn = createFunction("function-a")
    const builtFunction = { ...fn, _rev: "2", readiness: "ready" as const }
    mocks.fetchOne.mockResolvedValue(fn)
    mocks.build.mockReturnValueOnce(pendingBuild)
    mocks.save.mockResolvedValue({ ...fn, _rev: "3", source: "newer edit" })
    mocks.available.set(true)
    render(FunctionPage)

    const editor = await screen.findByRole("textbox")
    vi.useFakeTimers()
    await fireEvent.click(
      screen.getByRole("button", { name: "Build function" })
    )
    await fireEvent.input(editor, { target: { value: "newer edit" } })
    await act(() => vi.advanceTimersByTimeAsync(500))
    const building = screen.getByRole("button", { name: "Building..." })
    expect(building).toBeDisabled()
    expect(building.closest(".code-actions")).toHaveClass("build-in-progress")
    expect(building.querySelector(".ph-spinner-gap")).toHaveAttribute(
      "aria-hidden",
      "true"
    )
    expect(mocks.save).not.toHaveBeenCalled()

    await act(async () => {
      resolveBuild(builtFunction)
      await pendingBuild
      await vi.advanceTimersByTimeAsync(0)
    })

    expect(mocks.save).toHaveBeenCalledExactlyOnceWith(
      builtFunction,
      expect.objectContaining({ _rev: "2", source: "newer edit" })
    )
    expect(screen.getByRole("button", { name: "Build function" })).toBeEnabled()
  })

  it("saves input definitions with the current source and refreshes compile diagnostics", async () => {
    const fn = { ...createFunction("function-a"), source: "saved source" }
    mocks.fetchOne.mockResolvedValue(fn)
    mocks.save.mockImplementation(async (_fn, request) => ({
      ...fn,
      ...request,
      _rev: "2",
    }))
    mocks.available.set(true)
    render(FunctionPage)
    await fireEvent.click(await screen.findByRole("tab", { name: "Inputs" }))
    await fireEvent.click(screen.getByRole("button", { name: "Add input" }))
    await fireEvent.input(screen.getByPlaceholderText("Enter input name"), {
      target: { value: "customerId" },
    })
    await fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() =>
      expect(mocks.save).toHaveBeenCalledWith(
        expect.objectContaining({ _id: "function-a" }),
        expect.objectContaining({
          source: "saved source",
          inputSchema: [{ name: "customerId", type: "string" }],
        })
      )
    )
    await waitFor(() =>
      expect(mocks.compile).toHaveBeenLastCalledWith(
        expect.objectContaining({
          inputSchema: [{ name: "customerId", type: "string" }],
        })
      )
    )
    expect(screen.getByRole("tab", { name: "Inputs" })).toHaveAttribute(
      "aria-selected",
      "true"
    )
  })

  it("distinguishes unavailable Functions from missing author permission", async () => {
    mocks.canManageFunctions.mockReturnValue(false)
    render(FunctionPage)

    expect(screen.getByText("Functions are not available")).toBeInTheDocument()
    mocks.available.set(true)

    expect(
      await screen.findByText("You don't have permission to manage Functions")
    ).toBeInTheDocument()
    expect(mocks.fetchOne).not.toHaveBeenCalled()
  })

  it("loads only when enabled and ignores a late response from the previous route", async () => {
    let resolveFirst: (value: FunctionResponse) => void = () => undefined
    const firstResponse = new Promise<FunctionResponse>(resolve => {
      resolveFirst = resolve
    })
    mocks.fetchOne.mockImplementation((id: string) =>
      id === "function-a"
        ? firstResponse
        : Promise.resolve(createFunction("function-b"))
    )

    render(FunctionPage)
    expect(mocks.fetchOne).not.toHaveBeenCalled()
    expect(mocks.selectResource).not.toHaveBeenCalled()

    mocks.available.set(true)
    await waitFor(() =>
      expect(mocks.fetchOne).toHaveBeenCalledWith("function-a")
    )
    expect(mocks.selectResource).not.toHaveBeenCalled()

    mocks.params.set({ workspaceId: "app_dev_one", functionId: "function-b" })
    await waitFor(() =>
      expect(screen.getByTestId("function-name")).toHaveTextContent(
        "function-b"
      )
    )
    expect(mocks.selectResource).toHaveBeenLastCalledWith("function-b")

    resolveFirst(createFunction("function-a"))
    await firstResponse
    await waitFor(() =>
      expect(mocks.selectResource).toHaveBeenLastCalledWith("function-b")
    )
    expect(screen.getByTestId("function-name")).toHaveTextContent("function-b")
  })

  it("uses the saved revision after returning to the same Function during a save", async () => {
    let resolveSave: (value: FunctionResponse) => void = () => undefined
    const pendingSave = new Promise<FunctionResponse>(resolve => {
      resolveSave = resolve
    })
    mocks.fetchOne.mockImplementation(async (id: string) => createFunction(id))
    mocks.save
      .mockImplementationOnce(() => pendingSave)
      .mockImplementationOnce(async () => ({
        ...createFunction("function-a"),
        _rev: "3",
      }))
    mocks.available.set(true)

    render(FunctionPage)
    await screen.findByRole("button", { name: "Save" })
    await fireEvent.click(screen.getByRole("button", { name: "Save" }))

    mocks.params.set({ workspaceId: "app_dev_one", functionId: "function-b" })
    await waitFor(() =>
      expect(mocks.selectResource).toHaveBeenLastCalledWith("function-b")
    )
    mocks.params.set({ workspaceId: "app_dev_one", functionId: "function-a" })
    await waitFor(() => expect(mocks.fetchOne).toHaveBeenCalledTimes(3))
    await screen.findByRole("button", { name: "Save" })

    resolveSave({ ...createFunction("function-a"), _rev: "2" })
    await waitFor(() => expect(mocks.notificationsSuccess).toHaveBeenCalled())
    await fireEvent.click(screen.getByRole("button", { name: "Save" }))

    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(2))
    expect(mocks.save).toHaveBeenLastCalledWith(
      expect.objectContaining({ _rev: "2" }),
      expect.objectContaining({ _rev: "2" })
    )
  })

  it("does not compile after a pending save finishes on an unmounted editor", async () => {
    let resolveSave: (value: FunctionResponse) => void = () => undefined
    const pendingSave = new Promise<FunctionResponse>(resolve => {
      resolveSave = resolve
    })
    const fn = createFunction("function-a")
    mocks.fetchOne.mockResolvedValue(fn)
    mocks.save.mockImplementationOnce(() => pendingSave)
    mocks.available.set(true)
    const view = render(FunctionPage)

    await screen.findByRole("button", { name: "Save" })
    vi.useFakeTimers()
    await fireEvent.click(screen.getByRole("button", { name: "Save" }))
    const compilationsBeforeUnmount = mocks.compile.mock.calls.length
    view.unmount()
    await act(async () => {
      resolveSave({ ...fn, _rev: "2" })
      await pendingSave
      await vi.advanceTimersByTimeAsync(0)
    })

    expect(mocks.save).toHaveBeenCalledTimes(1)
    expect(mocks.compile).toHaveBeenCalledTimes(compilationsBeforeUnmount)
    expect(mocks.notificationsSuccess).not.toHaveBeenCalled()
  })

  it("waits for an in-flight save after returning to a Function and builds the saved revision", async () => {
    let resolveSave: (value: FunctionResponse) => void = () => undefined
    const pendingSave = new Promise<FunctionResponse>(resolve => {
      resolveSave = resolve
    })
    const functionA = { ...createFunction("function-a"), source: "A original" }
    mocks.fetchOne.mockImplementation(async (id: string) =>
      id === functionA._id ? functionA : createFunction(id)
    )
    mocks.save.mockImplementationOnce(() => pendingSave)
    mocks.build.mockImplementation(async (fn: FunctionResponse) => ({
      ...fn,
      readiness: "ready",
    }))
    mocks.available.set(true)
    render(FunctionPage)

    const editor = await screen.findByRole("textbox")
    vi.useFakeTimers()
    await fireEvent.input(editor, { target: { value: "A edited" } })
    await act(() => vi.advanceTimersByTimeAsync(500))
    await act(async () => {
      mocks.params.set({ workspaceId: "app_dev_one", functionId: "function-b" })
      await vi.advanceTimersByTimeAsync(0)
    })
    await act(async () => {
      mocks.params.set({ workspaceId: "app_dev_one", functionId: "function-a" })
      await vi.advanceTimersByTimeAsync(0)
    })
    const buildButton = screen.getByRole("button", { name: "Build function" })
    await fireEvent.click(buildButton)
    expect(screen.getByRole("button", { name: "Preparing..." })).toBeDisabled()
    expect(mocks.build).not.toHaveBeenCalled()
    await act(async () => {
      resolveSave({ ...functionA, _rev: "2", source: "A edited" })
      await pendingSave
    })
    await act(() => vi.advanceTimersByTimeAsync(0))

    expect(mocks.save).toHaveBeenCalledTimes(1)
    expect(mocks.build).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        _id: "function-a",
        _rev: "2",
        source: "A edited",
      })
    )
  })

  it("preserves newer edits after returning while a previous save finishes", async () => {
    let resolveSave: (value: FunctionResponse) => void = () => undefined
    const pendingSave = new Promise<FunctionResponse>(resolve => {
      resolveSave = resolve
    })
    mocks.fetchOne.mockImplementation(async (id: string) => createFunction(id))
    mocks.save.mockImplementationOnce(() => pendingSave)
    mocks.save.mockImplementation(async (fn, request) => ({
      ...fn,
      ...request,
    }))
    mocks.available.set(true)
    render(FunctionPage)

    const editor = await screen.findByRole("textbox")
    vi.useFakeTimers()
    await fireEvent.input(editor, { target: { value: "A first edit" } })
    await act(() => vi.advanceTimersByTimeAsync(500))
    await act(async () => {
      mocks.params.set({ workspaceId: "app_dev_one", functionId: "function-b" })
      await vi.advanceTimersByTimeAsync(0)
    })
    await act(async () => {
      mocks.params.set({ workspaceId: "app_dev_one", functionId: "function-a" })
      await vi.advanceTimersByTimeAsync(0)
    })
    await fireEvent.input(screen.getByRole("textbox"), {
      target: { value: "A newer edit" },
    })
    await act(() => vi.advanceTimersByTimeAsync(500))
    await act(async () => {
      resolveSave({
        ...createFunction("function-a"),
        _rev: "2",
        source: "A first edit",
      })
      await pendingSave
    })

    expect(screen.getByRole("textbox")).toHaveValue("A newer edit")
    expect(mocks.save).toHaveBeenCalledTimes(2)
    expect(mocks.save).toHaveBeenLastCalledWith(
      expect.objectContaining({ _id: "function-a", _rev: "2" }),
      expect.objectContaining({ _rev: "2", source: "A newer edit" })
    )
  })

  it("enables Build on the selected Function after another Function's save finishes", async () => {
    let resolveSave: (value: FunctionResponse) => void = () => undefined
    const pendingSave = new Promise<FunctionResponse>(resolve => {
      resolveSave = resolve
    })
    mocks.fetchOne.mockImplementation(async (id: string) => createFunction(id))
    mocks.save.mockImplementationOnce(() => pendingSave)
    mocks.build.mockImplementation(async (fn: FunctionResponse) => ({
      ...fn,
      readiness: "ready",
    }))
    mocks.available.set(true)
    render(FunctionPage)

    await screen.findByRole("button", { name: "Save" })
    vi.useFakeTimers()
    await fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await act(async () => {
      mocks.params.set({ workspaceId: "app_dev_one", functionId: "function-b" })
      await vi.advanceTimersByTimeAsync(0)
    })
    await act(async () => {
      resolveSave({ ...createFunction("function-a"), _rev: "2" })
      await pendingSave
    })
    await fireEvent.click(
      screen.getByRole("button", { name: "Build function" })
    )

    expect(mocks.build).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ _id: "function-b", _rev: "1" })
    )
  })

  it("does not save the newly selected Function source into the previous Function", async () => {
    let resolveSave: (value: FunctionResponse) => void = () => undefined
    const pendingSave = new Promise<FunctionResponse>(resolve => {
      resolveSave = resolve
    })
    const functionA = { ...createFunction("function-a"), source: "A original" }
    const functionB = { ...createFunction("function-b"), source: "B original" }
    mocks.fetchOne.mockImplementation(async (id: string) =>
      id === functionA._id ? functionA : functionB
    )
    mocks.save.mockImplementationOnce(() => pendingSave)
    mocks.save.mockImplementation(async (fn, request) => ({
      ...fn,
      ...request,
    }))
    mocks.available.set(true)
    render(FunctionPage)

    const editor = await screen.findByRole("textbox")
    vi.useFakeTimers()
    await fireEvent.input(editor, {
      target: { value: "A edited" },
    })
    await act(() => vi.advanceTimersByTimeAsync(500))
    await act(async () => {
      mocks.params.set({ workspaceId: "app_dev_one", functionId: "function-b" })
      await vi.advanceTimersByTimeAsync(0)
    })
    await act(async () => {
      resolveSave({ ...functionA, _rev: "2", source: "A edited" })
      await pendingSave
    })
    await act(() => vi.advanceTimersByTimeAsync(500))

    expect(screen.getByTestId("function-name")).toHaveTextContent("function-b")
    expect(screen.getByRole("textbox")).toHaveValue("B original")
    expect(mocks.save).toHaveBeenCalledTimes(1)
    expect(mocks.save).toHaveBeenCalledWith(
      expect.objectContaining({ _id: "function-a" }),
      expect.objectContaining({ source: "A edited" })
    )
  })

  it("saves edits to the newly selected Function after a previous save finishes", async () => {
    let resolveSave: (value: FunctionResponse) => void = () => undefined
    const pendingSave = new Promise<FunctionResponse>(resolve => {
      resolveSave = resolve
    })
    mocks.fetchOne.mockImplementation(async (id: string) => createFunction(id))
    mocks.save.mockImplementationOnce(() => pendingSave)
    mocks.save.mockImplementation(async (fn, request) => ({
      ...fn,
      ...request,
    }))
    mocks.available.set(true)
    render(FunctionPage)

    const editor = await screen.findByRole("textbox")
    vi.useFakeTimers()
    await fireEvent.input(editor, {
      target: { value: "A edited" },
    })
    await act(() => vi.advanceTimersByTimeAsync(500))
    await act(async () => {
      mocks.params.set({ workspaceId: "app_dev_one", functionId: "function-b" })
      await vi.advanceTimersByTimeAsync(0)
    })
    await fireEvent.input(screen.getByRole("textbox"), {
      target: { value: "B edited" },
    })
    await act(() => vi.advanceTimersByTimeAsync(500))
    await act(async () => {
      resolveSave({
        ...createFunction("function-a"),
        _rev: "2",
        source: "A edited",
      })
      await pendingSave
    })

    expect(mocks.save).toHaveBeenCalledTimes(2)

    expect(screen.getByTestId("function-name")).toHaveTextContent("function-b")
    expect(mocks.save).toHaveBeenLastCalledWith(
      expect.objectContaining({ _id: "function-b" }),
      expect.objectContaining({ source: "B edited" })
    )
  })

  it("does not show a previous Function's save error on the selected Function", async () => {
    let rejectSave: (error: Error) => void = () => undefined
    const pendingSave = new Promise<FunctionResponse>((_resolve, reject) => {
      rejectSave = reject
    })
    mocks.fetchOne.mockImplementation(async (id: string) => createFunction(id))
    mocks.save.mockImplementationOnce(() => pendingSave)
    mocks.available.set(true)
    render(FunctionPage)

    const editor = await screen.findByRole("textbox")
    vi.useFakeTimers()
    await fireEvent.input(editor, {
      target: { value: "A edited" },
    })
    await act(() => vi.advanceTimersByTimeAsync(500))
    await act(async () => {
      mocks.params.set({ workspaceId: "app_dev_one", functionId: "function-b" })
      await vi.advanceTimersByTimeAsync(0)
    })
    await act(async () => {
      rejectSave(new Error("A save failed"))
      await pendingSave.catch(() => undefined)
    })

    expect(mocks.save).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ _id: "function-a" }),
      expect.objectContaining({ source: "A edited" })
    )
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    expect(screen.getByTestId("function-name")).toHaveTextContent("function-b")
  })
})
