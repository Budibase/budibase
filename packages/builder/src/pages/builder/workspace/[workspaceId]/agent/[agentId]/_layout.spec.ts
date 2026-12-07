import { mount, tick, unmount } from "svelte"
import { writable } from "svelte/store"
import { afterEach, describe, expect, it, vi } from "vitest"
import AgentLayout from "./_layout.svelte"

const { fetchTools } = vi.hoisted(() => ({ fetchTools: vi.fn() }))

vi.mock("@/stores/portal", () => ({
  agentsStore: Object.assign(
    writable({ agentsLoaded: true, toolsLoaded: true }),
    {
      fetchTools,
    }
  ),
  featureFlags: writable({}),
  selectedAgent: writable(undefined),
}))
vi.mock("@roxi/routify", () => ({
  goto: writable(vi.fn()),
  isActive: writable((path: string) => path === "./operation"),
  params: writable({ workspaceId: "workspace-1" }),
}))
vi.mock("@/helpers/urlStateSync", () => ({ syncURLToState: vi.fn() }))
vi.mock("@/stores/builder", () => ({ deploymentStore: {} }))
vi.mock("@budibase/bbui", () => ({
  Icon: vi.fn(),
  Layout: vi.fn(),
  notifications: {},
}))
vi.mock("@/components/common/LiveToggleButton.svelte", () => ({
  default: vi.fn(),
}))
vi.mock("@/components/common/TopBar.svelte", () => ({ default: vi.fn() }))
vi.mock("./AgentChatPanel.svelte", () => ({ default: vi.fn() }))
vi.mock("./AgentTabList.svelte", () => ({ default: vi.fn() }))
vi.mock("./AgentUnpublishedChangesIndicator.svelte", () => ({
  default: vi.fn(),
}))

describe("agent tool catalog", () => {
  afterEach(() => {
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  it("refreshes cached tools when returning to an agent", async () => {
    const layout = mount(AgentLayout, { target: document.body })
    await tick()
    expect(fetchTools).toHaveBeenCalledTimes(1)
    await unmount(layout)
  })

  it("refreshes when returning from another tab", async () => {
    const layout = mount(AgentLayout, { target: document.body })
    await tick()
    fetchTools.mockClear()
    const visibility = vi.spyOn(document, "visibilityState", "get")
    visibility.mockReturnValue("hidden")
    document.dispatchEvent(new Event("visibilitychange"))
    expect(fetchTools).not.toHaveBeenCalled()
    visibility.mockReturnValue("visible")
    document.dispatchEvent(new Event("visibilitychange"))
    expect(fetchTools).toHaveBeenCalledTimes(1)
    await unmount(layout)
    document.dispatchEvent(new Event("visibilitychange"))
    expect(fetchTools).toHaveBeenCalledTimes(1)
  })
})
