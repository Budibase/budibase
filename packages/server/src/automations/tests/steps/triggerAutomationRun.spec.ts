import * as automation from "../../index"
import TestConfiguration from "../../../tests/utilities/TestConfiguration"
import { captureRunMetadata } from "../utilities"
import { createAutomationBuilder } from "../utilities/AutomationTestBuilder"
import {
  AutomationStatus,
  FilterCondition,
  LoopStepType,
} from "@budibase/types"

describe("Test triggering an automation from another automation", () => {
  const config = new TestConfiguration()

  beforeAll(async () => {
    await automation.init()
    await config.init()
    await config.api.automation.deleteAll()
  })

  afterAll(async () => {
    await automation.shutdown()
    config.end()
  })

  it("should trigger an other server log automation", async () => {
    const { automation } = await createAutomationBuilder(config)
      .onAppAction()
      .serverLog({ text: "Hello World" })
      .save()

    const result = await createAutomationBuilder(config)
      .onAppAction()
      .triggerAutomationRun({
        automation: {
          automationId: automation._id!,
        },
      })
      .test({ fields: {} })

    expect(result.steps[0].outputs.success).toBe(true)
  })

  it("should pass the triggering user to the child automation", async () => {
    const { automation } = await createAutomationBuilder(config)
      .onAppAction()
      .serverLog({ text: "{{ [user].[email] }}" })
      .save()

    const result = await createAutomationBuilder(config)
      .onAppAction()
      .triggerAutomationRun({
        automation: {
          automationId: automation._id!,
        },
      })
      .test({ fields: {} })

    expect(result.steps[0].outputs.value[1].outputs.message).toContain(
      "example.com"
    )
  })

  it("preserves child step positions without exposing the trigger payload or inputs", async () => {
    const { automation } = await createAutomationBuilder(config)
      .onAppAction()
      .serverLog({ text: "Hello World" })
      .save()

    const result = await createAutomationBuilder(config)
      .onAppAction()
      .triggerAutomationRun({
        automation: { automationId: automation._id! },
      })
      .test({ fields: {} })

    const childSteps = result.steps[0].outputs.value
    expect(childSteps).toHaveLength(2)
    expect(childSteps[0]).toStrictEqual({
      id: expect.any(String),
      stepId: expect.any(String),
    })
    expect(childSteps[1].outputs.message).toContain("Hello World")
    expect(childSteps[1]).not.toHaveProperty("inputs")
  })

  it("attributes the child run to the parent automation, even in a test run", async () => {
    const { automation: child } = await createAutomationBuilder(config)
      .onAppAction()
      .serverLog({ text: "{{ [user].[email] }}" })
      .save()
    const parent = await createAutomationBuilder(config)
      .onAppAction()
      .name("Parent workflow")
      .triggerAutomationRun({
        automation: {
          automationId: child._id!,
        },
      })
      .save()

    const metadata = await captureRunMetadata(() => parent.test({ fields: {} }))

    const { _id, firstName, lastName } = config.getUser()
    expect(metadata).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          asset: expect.objectContaining({ id: child._id }),
          triggeredBy: {
            type: "automation",
            id: parent.automation._id,
            label: "Parent workflow",
          },
        }),
        expect.objectContaining({
          asset: expect.objectContaining({ id: parent.automation._id }),
          triggeredBy: {
            type: "user",
            id: _id,
            label: `${firstName} ${lastName}`,
          },
        }),
      ])
    )
    expect(metadata).toHaveLength(2)
  })

  it("should fail gracefully if the automation id is incorrect", async () => {
    const result = await createAutomationBuilder(config)
      .onAppAction()
      .triggerAutomationRun({
        automation: {
          // @ts-expect-error - incorrect on purpose
          automationId: null,
        },
      })
      .test({ fields: {} })

    expect(result.steps[0].outputs.success).toBe(false)
  })

  it("should fail if the child automation times out", async () => {
    const { automation } = await createAutomationBuilder(config)
      .onAppAction()
      .delay({ time: 1000 })
      .save()

    const result = await createAutomationBuilder(config)
      .onAppAction()
      .triggerAutomationRun({
        automation: {
          automationId: automation._id!,
        },
        timeout: 0.1,
      })
      .test({ fields: {} })

    expect(result.steps[0].outputs.success).toBe(false)
    expect(result.steps[0].outputs.status).toBe(AutomationStatus.TIMED_OUT)
    expect(result.status).toBe(AutomationStatus.ERROR)
  })

  it("should stop the parent when the child automation stops", async () => {
    const { automation } = await createAutomationBuilder(config)
      .onAppAction()
      .filter({
        field: "1",
        condition: FilterCondition.EQUAL,
        value: "2",
      })
      .serverLog({ text: "This should not execute" })
      .save()

    const result = await createAutomationBuilder(config)
      .onAppAction()
      .triggerAutomationRun({
        automation: {
          automationId: automation._id!,
        },
      })
      .serverLog({ text: "This should not execute either" })
      .test({ fields: {} })

    expect(result.steps[0].outputs.success).toBe(true)
    expect(result.steps[0].outputs.status).toBe(AutomationStatus.STOPPED)
    expect(result.steps[1]).toBeUndefined()
    expect(result.status).toBe(AutomationStatus.STOPPED)
  })

  it("should stop the parent when the child automation errors", async () => {
    const { automation } = await createAutomationBuilder(config)
      .onAppAction()
      .executeScript({
        code: `throw new Error("Child failure")`,
      })
      .save()

    const result = await createAutomationBuilder(config)
      .onAppAction()
      .triggerAutomationRun({
        automation: {
          automationId: automation._id!,
        },
      })
      .serverLog({ text: "This should not execute either" })
      .test({ fields: {} })

    expect(result.steps[0].outputs.success).toBe(false)
    expect(result.steps[0].outputs.status).toBe(AutomationStatus.ERROR)
    expect(result.steps[1]).toBeUndefined()
    expect(result.status).toBe(AutomationStatus.ERROR)
  })

  it("should stop the parent when the child automation stops inside a loop", async () => {
    const { automation } = await createAutomationBuilder(config)
      .onAppAction()
      .filter({
        field: "1",
        condition: FilterCondition.EQUAL,
        value: "2",
      })
      .serverLog({ text: "This should not execute" })
      .save()

    const result = await createAutomationBuilder(config)
      .onAppAction()
      .loop({
        option: LoopStepType.ARRAY,
        binding: [1],
      })
      .triggerAutomationRun({
        automation: {
          automationId: automation._id!,
        },
      })
      .serverLog({ text: "This should not execute either" })
      .test({ fields: {} })

    expect(result.steps[0].outputs.status).toBe(AutomationStatus.STOPPED)
    expect(result.status).toBe(AutomationStatus.STOPPED)
  })

  it("should stop at the loop step when a child automation fails", async () => {
    const { automation } = await createAutomationBuilder(config)
      .onAppAction()
      .executeScript({
        code: `throw new Error("Child failure")`,
      })
      .save()

    const result = await createAutomationBuilder(config)
      .onAppAction()
      .loop({
        option: LoopStepType.ARRAY,
        binding: [1],
      })
      .triggerAutomationRun({
        automation: {
          automationId: automation._id!,
        },
      })
      .serverLog({ text: "This should not execute either" })
      .test({ fields: {} })

    expect(result.steps[0].outputs.success).toBe(false)
    expect(result.steps[1]).toBeUndefined()
    expect(result.status).toBe(AutomationStatus.ERROR)
  })

  it("should preserve step history when child automation times out with multiple steps", async () => {
    const { automation } = await createAutomationBuilder(config)
      .onAppAction()
      .serverLog({ text: "Step 1 - Before delay" })
      .delay({ time: 500 })
      .serverLog({ text: "Step 2 - After delay (should not appear)" })
      .save()

    const result = await createAutomationBuilder(config)
      .onAppAction()
      .triggerAutomationRun({
        automation: {
          automationId: automation._id!,
        },
        timeout: 0.2,
      })
      .test({ fields: {} })

    expect(result.steps[0].outputs.success).toBe(false)
    expect(result.steps[0].outputs.status).toBe(AutomationStatus.TIMED_OUT)

    const triggeredAutomationResult = result.steps[0].outputs
    expect(triggeredAutomationResult.value.length).toBeGreaterThan(0)

    const firstStep = triggeredAutomationResult.value[0]
    expect(firstStep.stepId || firstStep.outputs).toBeDefined()
  })

  it("should run trigger automation synchronously - subsequent steps should wait", async () => {
    const { automation } = await createAutomationBuilder(config)
      .onAppAction()
      .delay({ time: 150 })
      .serverLog({ text: "Child automation completed" })
      .save()

    const startTime = performance.now()

    const result = await createAutomationBuilder(config)
      .onAppAction()
      .serverLog({ text: "Before trigger" })
      .triggerAutomationRun({
        automation: {
          automationId: automation._id!,
        },
      })
      .serverLog({ text: "After trigger - should wait for child" })
      .test({ fields: {} })

    const endTime = performance.now()
    const totalTime = endTime - startTime

    expect(totalTime).toBeGreaterThanOrEqual(150)

    expect(result.steps).toHaveLength(3)
    expect(result.steps[0].outputs.success).toBe(true)
    expect(result.steps[1].outputs.success).toBe(true)
    expect(result.steps[2].outputs.success).toBe(true)
    expect(result.status).toBe(AutomationStatus.SUCCESS)
  })

  it("should show all executed steps in history even with partial timeout", async () => {
    const { automation } = await createAutomationBuilder(config)
      .onAppAction()
      .serverLog({ text: "Step 1 executed" })
      .serverLog({ text: "Step 2 executed" })
      .delay({ time: 400 })
      .serverLog({ text: "Step 3 - should not execute" })
      .save()

    const result = await createAutomationBuilder(config)
      .onAppAction()
      .triggerAutomationRun({
        automation: {
          automationId: automation._id!,
        },
        timeout: 0.3, // Allow enough time for the first 2 steps but not the delay
      })
      .test({ fields: {} })

    expect(result.steps[0].outputs.success).toBe(false)
    expect(result.steps[0].outputs.status).toBe(AutomationStatus.TIMED_OUT)

    const triggeredAutomationResult = result.steps[0].outputs
    expect(triggeredAutomationResult.value[0]).toBeDefined()
    expect(triggeredAutomationResult.value[1]).toBeDefined()
  })

  it("should not execute subsequent steps in parent when child automation times out immediately", async () => {
    const { automation } = await createAutomationBuilder(config)
      .onAppAction()
      .delay({ time: 300 })
      .save()

    const result = await createAutomationBuilder(config)
      .onAppAction()
      .serverLog({ text: "Before trigger" })
      .triggerAutomationRun({
        automation: {
          automationId: automation._id!,
        },
        timeout: 0.1, // Very short timeout
      })
      .serverLog({ text: "After trigger - should not execute" })
      .test({ fields: {} })

    expect(result.steps).toHaveLength(2)
    expect(result.steps[0].outputs.success).toBe(true)
    expect(result.steps[1].outputs.success).toBe(false)
    expect(result.steps[1].outputs.status).toBe(AutomationStatus.TIMED_OUT)
  })

  it("should continue executing subsequent steps when child automation times out and continue on error is enabled", async () => {
    const { automation } = await createAutomationBuilder(config)
      .onAppAction()
      .delay({ time: 300 })
      .save()

    const result = await createAutomationBuilder(config)
      .onAppAction()
      .serverLog({ text: "Before trigger" })
      .triggerAutomationRun({
        automation: {
          automationId: automation._id!,
        },
        timeout: 0.1,
        continueOnError: true,
      })
      .serverLog({ text: "After trigger - should execute" })
      .test({ fields: {} })

    expect(result.steps).toHaveLength(3)
    expect(result.steps[0].outputs.success).toBe(true)
    expect(result.steps[1].outputs.success).toBe(false)
    expect(result.steps[1].outputs.status).toBe(AutomationStatus.TIMED_OUT)
    expect(result.steps[2].outputs.success).toBe(true)
  })

  it("should handle multiple trigger automation steps with timeouts correctly", async () => {
    const { automation: quickAutomation } = await createAutomationBuilder(
      config
    )
      .onAppAction()
      .serverLog({ text: "Quick automation" })
      .save()

    const { automation: slowAutomation } = await createAutomationBuilder(config)
      .onAppAction()
      .delay({ time: 250 })
      .serverLog({ text: "Slow automation" })
      .save()

    const result = await createAutomationBuilder(config)
      .onAppAction()
      .triggerAutomationRun({
        automation: {
          automationId: quickAutomation._id!,
        },
      })
      .triggerAutomationRun({
        automation: {
          automationId: slowAutomation._id!,
        },
        timeout: 0.1,
      })
      .serverLog({ text: "Final step" })
      .test({ fields: {} })

    expect(result.steps).toHaveLength(2)
    expect(result.steps[0].outputs.success).toBe(true)
    expect(result.steps[1].outputs.success).toBe(false)
    expect(result.steps[1].outputs.status).toBe(AutomationStatus.TIMED_OUT)
  })
})
