const mockPending = new Set<Promise<void>>()

function mockTrack(task: Promise<void>) {
  mockPending.add(task)
  return task.finally(() => {
    mockPending.delete(task)
  })
}

jest.mock("@budibase/backend-core/src/events/events", () => {
  const actual = jest.requireActual<
    typeof import("../../../backend-core/src/events/events")
  >("@budibase/backend-core/src/events/events")
  return {
    ...actual,
    publishEvent: (...args: Parameters<typeof actual.publishEvent>) => {
      const task = actual.publishEvent(...args)
      return args[0].startsWith("action:") ? mockTrack(task) : task
    },
  }
})

jest.mock("../sdk/workspace/platformActions/cleanup", () => {
  const actual = jest.requireActual<
    typeof import("../sdk/workspace/platformActions/cleanup")
  >("../sdk/workspace/platformActions/cleanup")
  return {
    ...actual,
    clearOldHistoryOnSessionEnd: (
      ...args: Parameters<typeof actual.clearOldHistoryOnSessionEnd>
    ) => mockTrack(actual.clearOldHistoryOnSessionEnd(...args)),
  }
})

export async function settlePlatformActions() {
  const { drainTestIndexQueue } = jest.requireActual<
    typeof import("../../../backend-core/src/events/processors/platformActions/indexQueue")
  >("@budibase/backend-core/src/events/processors/platformActions/indexQueue")

  // Action events enqueue index jobs, and index jobs can trigger history cleanup.
  await Promise.allSettled(mockPending)
  await drainTestIndexQueue()
  await Promise.allSettled(mockPending)
}
