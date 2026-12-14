jest.mock("@budibase/backend-core", () => {
  const actual = jest.requireActual("@budibase/backend-core")
  return {
    ...actual,
    context: {
      ...actual.context,
      doInFeatureFlagOverrideContext: jest.fn(
        actual.context.doInFeatureFlagOverrideContext
      ),
    },
    events: {
      ...actual.events,
      action: {
        ...actual.events.action,
        automationStepExecuted: jest.fn(),
        automationStepFailed: jest.fn(),
      },
      platformActions: {
        ...actual.events.platformActions,
        enqueuePlatformActionSessionLifecycle: jest
          .fn()
          .mockResolvedValue(undefined),
      },
    },
  }
})

jest.mock("../automations/logging", () => ({
  storeLog: jest.fn(),
}))

jest.mock("../middleware/functionsEnabled", () => {
  const actual = jest.requireActual("../middleware/functionsEnabled")
  return {
    ...actual,
    areFunctionsEnabled: jest.fn(actual.areFunctionsEnabled),
  }
})

import { context, events } from "@budibase/backend-core"
import {
  ActionFailureReason,
  AutomationActionStepId,
  AutomationData,
  AutomationStep,
  AutomationEventType,
  AutomationStepType,
  AutomationTestProgressEvent,
  AutomationTriggerStepId,
  AutomationStepResult,
  AutomationStatus,
  FunctionErrorCode,
} from "@budibase/types"
import { Job } from "bull"
import { BUILTIN_ACTION_DEFINITIONS, TRIGGER_DEFINITIONS } from "../automations"
import TestConfiguration from "../tests/utilities/TestConfiguration"
import { basicAutomation } from "../tests/utilities/structures"
import { execute, executeInThread, removeStalled } from "./automation"
import sdk from "../sdk"
import { automations } from "@budibase/shared-core"
import { storeLog } from "../automations/logging"
import { automationQueue } from "../automations/bullboard"
import { createAutomationBuilder } from "../automations/tests/utilities/AutomationTestBuilder"
import { areFunctionsEnabled } from "../middleware/functionsEnabled"

const isAutomationStepResult = (
  result: AutomationTestProgressEvent["result"]
): result is AutomationStepResult => !!result && "outputs" in result

describe("automation thread", () => {
  const config = new TestConfiguration()
  const mockStoreLog = jest.mocked(storeLog)

  beforeAll(async () => {
    await config.init()
  })

  afterAll(() => {
    config.end()
  })

  it("restores feature flag overrides for the automation run", async () => {
    const appId = config.getProdWorkspaceId()
    const featureFlagOverrides = {
      AI_AGENT_ACTIVITY: true,
    }
    const overrideContext = jest.mocked(context.doInFeatureFlagOverrideContext)
    const automation = basicAutomation({ appId })
    const data: AutomationData = {
      automation,
      event: { appId },
      featureFlagOverrides,
    }
    const job = {
      id: "feature-flag-job",
      data,
    } as Job<AutomationData>

    await executeInThread(job)

    expect(overrideContext).toHaveBeenCalledWith(
      featureFlagOverrides,
      expect.any(Function)
    )
    overrideContext.mockClear()
  })

  it("returns a configuration error for a missing Function ID", async () => {
    const appId = config.getDevWorkspaceId()
    const automation = createAutomationBuilder(config)
      .onAppAction()
      .executeFunction({ functionId: "", inputs: {} })
      .build()
    Reflect.deleteProperty(automation.definition.steps[0].inputs, "functionId")
    jest.mocked(areFunctionsEnabled).mockResolvedValueOnce(true)
    const job = {
      data: {
        automation: { ...automation, _id: "automation_missing_function" },
        event: { appId },
      },
    } as Job<AutomationData>

    const result = await executeInThread(job)

    expect(
      result.steps.find(
        step => step.stepId === AutomationActionStepId.EXECUTE_FUNCTION
      )
    ).toMatchObject({
      outputs: {
        success: false,
        error: {
          code: FunctionErrorCode.FUNCTION_CONFIGURATION_ERROR,
          message:
            "The Function automation step is missing required configuration",
        },
      },
    })
  })

  it("does not disable a cron schedule when a repeatable job stalls", async () => {
    const prodAppId = config.getProdWorkspaceId()
    const removeRepeatableByKey = jest.fn()
    const getBullQueue = jest.spyOn(automationQueue, "getBullQueue")

    const automation = basicAutomation({
      _id: "automation_stalled_cron",
      appId: prodAppId,
      definition: {
        trigger: {
          id: "cron-trigger",
          type: AutomationStepType.TRIGGER,
          name: TRIGGER_DEFINITIONS.CRON.name,
          tagline: TRIGGER_DEFINITIONS.CRON.tagline,
          description: TRIGGER_DEFINITIONS.CRON.description,
          icon: TRIGGER_DEFINITIONS.CRON.icon,
          schema: TRIGGER_DEFINITIONS.CRON.schema,
          stepId: AutomationTriggerStepId.CRON,
          event: AutomationEventType.CRON_TRIGGER,
          inputs: { cron: "* * * * *" },
        },
        steps: [],
      },
    })

    const job = {
      id: `${prodAppId}_cron_existing`,
      data: {
        automation,
        event: {
          appId: prodAppId,
        },
      },
    } as Job<AutomationData>

    getBullQueue.mockReturnValue({
      getRepeatableJobs: jest.fn().mockResolvedValue([
        {
          id: job.id,
          key: `${job.id}:cron:* * * * *`,
        },
      ]),
      removeRepeatableByKey,
    } as unknown as ReturnType<typeof automationQueue.getBullQueue>)

    try {
      await removeStalled(job)

      expect(removeRepeatableByKey).not.toHaveBeenCalled()
    } finally {
      getBullQueue.mockRestore()
    }
  })

  it("signals the run failed when a job stalls", async () => {
    jest.clearAllMocks()
    const prodAppId = config.getProdWorkspaceId()

    const job = {
      id: "stalled-job",
      data: {
        automation: basicAutomation({
          _id: "automation_stalled",
          appId: prodAppId,
        }),
        event: { appId: prodAppId },
      },
    } as Job<AutomationData>

    await removeStalled(job)

    expect(
      events.platformActions.enqueuePlatformActionSessionLifecycle
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceType: "automation_run",
        sourceId: "stalled-job",
        signal: "failed",
      })
    )
  })

  it.each([undefined, "original-run"])(
    "signals a missing automation ID in the workspace context (runId: %s)",
    async runId => {
      jest.clearAllMocks()
      const appId = config.getProdWorkspaceId()
      const job = {
        id: "missing-automation-id-job",
        data: {
          automation: basicAutomation({ appId, _id: undefined }),
          event: { appId, runId },
        },
      } as Job<AutomationData>
      const callback = jest.fn()
      const enqueue = jest.mocked(
        events.platformActions.enqueuePlatformActionSessionLifecycle
      )
      let signalledWorkspaceId: string | undefined
      enqueue.mockImplementationOnce(async () => {
        signalledWorkspaceId = context.getWorkspaceId()
      })

      await expect(execute(job, callback)).rejects.toThrow(
        "Unable to execute, event doesn't contain automation ID."
      )

      expect(signalledWorkspaceId).toBe(appId)
      expect(enqueue).toHaveBeenCalledTimes(1)
      expect(enqueue).toHaveBeenCalledWith({
        sourceType: "automation_run",
        sourceId: runId ?? job.id,
        signal: "failed",
      })
      expect(callback).not.toHaveBeenCalled()
    }
  )

  it("signals the run failed when preparation fails before execution starts", async () => {
    jest.clearAllMocks()
    const appId = config.getDevWorkspaceId()

    const job = {
      id: "prep-failure-job",
      data: {
        automation: basicAutomation({
          _id: "automation_does_not_exist",
          appId,
          definition: {
            trigger: {
              id: "cron-trigger",
              type: AutomationStepType.TRIGGER,
              name: TRIGGER_DEFINITIONS.CRON.name,
              tagline: TRIGGER_DEFINITIONS.CRON.tagline,
              description: TRIGGER_DEFINITIONS.CRON.description,
              icon: TRIGGER_DEFINITIONS.CRON.icon,
              schema: TRIGGER_DEFINITIONS.CRON.schema,
              stepId: AutomationTriggerStepId.CRON,
              event: AutomationEventType.CRON_TRIGGER,
              inputs: { cron: "* * * * *" },
            },
            steps: [],
          },
        }),
        event: { appId },
      },
    } as Job<AutomationData>

    await expect(executeInThread(job)).rejects.toThrow()

    expect(
      events.platformActions.enqueuePlatformActionSessionLifecycle
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceType: "automation_run",
        sourceId: "prep-failure-job",
        signal: "failed",
      })
    )
  })

  it("skips a repeatable cron job when the saved automation is disabled", async () => {
    const appId = config.getProdWorkspaceId()
    const cron = "* * * * *"
    const automation = await context.doInWorkspaceContext(appId, async () => {
      const automation = await sdk.automations.create({
        ...createAutomationBuilder(config).onCron({ cron }).build(),
        appId,
      })
      await sdk.automations.update({ ...automation, disabled: true })
      return automation
    })
    const job = {
      id: "repeat:stale-cron:123",
      opts: { repeat: { cron } },
      data: { automation, event: { appId, timestamp: Date.now() } },
    } as Job<AutomationData>
    const callback = jest.fn()

    await execute(job, callback)

    expect(callback).toHaveBeenCalledWith(null, { skipped: true })
  })

  it("executes the latest automation definition for cron jobs", async () => {
    const prodAppId = config.getProdWorkspaceId()

    const initialAutomation = await context.doInWorkspaceContext(
      prodAppId,
      async () =>
        sdk.automations.create(
          basicAutomation({
            appId: prodAppId,
            definition: {
              trigger: {
                id: "cron-trigger",
                type: AutomationStepType.TRIGGER,
                name: TRIGGER_DEFINITIONS.CRON.name,
                tagline: TRIGGER_DEFINITIONS.CRON.tagline,
                description: TRIGGER_DEFINITIONS.CRON.description,
                icon: TRIGGER_DEFINITIONS.CRON.icon,
                schema: TRIGGER_DEFINITIONS.CRON.schema,
                stepId: AutomationTriggerStepId.CRON,
                event: AutomationEventType.CRON_TRIGGER,
                inputs: { cron: "* * * * *" },
              },
              steps: [],
            },
          })
        )
    )

    const { id: _ignored, ...serverLogDefinition } =
      BUILTIN_ACTION_DEFINITIONS.SERVER_LOG as AutomationStep
    const serverLogStep: AutomationStep = {
      ...serverLogDefinition,
      id: "server-log-step",
      stepId: AutomationActionStepId.SERVER_LOG,
      inputs: { text: "updated definition" },
    }

    const updatedAutomation = await context.doInWorkspaceContext(
      prodAppId,
      async () =>
        sdk.automations.update({
          ...initialAutomation,
          definition: {
            ...initialAutomation.definition,
            steps: [serverLogStep],
          },
        })
    )

    const job = {
      data: {
        automation: initialAutomation,
        event: {
          appId: prodAppId,
          timestamp: Date.now(),
        },
      },
    } as Job<AutomationData>

    const result = await executeInThread(job)

    expect(result.steps[0].stepId).toBe(AutomationTriggerStepId.CRON)
    const logStepResult = result.steps.find(
      step => step.id === serverLogStep.id
    )
    expect(logStepResult?.stepId).toBe(AutomationActionStepId.SERVER_LOG)
    expect(logStepResult?.outputs?.success).toBe(true)
    expect(updatedAutomation.definition.steps).toHaveLength(1)
  })

  describe("session metadata", () => {
    const captureLifecycleMetadata = () => {
      const captured: unknown[] = []
      jest
        .mocked(events.platformActions.enqueuePlatformActionSessionLifecycle)
        .mockImplementation(async source => {
          captured.push(context.getPlatformActionSessionMetadata(source))
        })
      return captured
    }

    it("snapshots the reloaded automation name and the queued origin", async () => {
      const prodAppId = config.getProdWorkspaceId()
      const automation = await context.doInWorkspaceContext(
        prodAppId,
        async () =>
          sdk.automations.create(
            basicAutomation({
              appId: prodAppId,
              name: "Ticket triage",
              definition: {
                trigger: {
                  id: "cron-trigger",
                  type: AutomationStepType.TRIGGER,
                  name: TRIGGER_DEFINITIONS.CRON.name,
                  tagline: TRIGGER_DEFINITIONS.CRON.tagline,
                  description: TRIGGER_DEFINITIONS.CRON.description,
                  icon: TRIGGER_DEFINITIONS.CRON.icon,
                  schema: TRIGGER_DEFINITIONS.CRON.schema,
                  stepId: AutomationTriggerStepId.CRON,
                  event: AutomationEventType.CRON_TRIGGER,
                  inputs: { cron: "* * * * *" },
                },
                steps: [],
              },
            })
          )
      )
      await context.doInWorkspaceContext(prodAppId, async () =>
        sdk.automations.update({ ...automation, name: "Renamed triage" })
      )
      const captured = captureLifecycleMetadata()

      const result = await executeInThread({
        id: "cron-run",
        data: {
          automation,
          event: {
            appId: prodAppId,
            timestamp: Date.now(),
            triggeredBy: { type: "schedule" },
          },
        },
      } as Job<AutomationData>)

      const expected = {
        asset: {
          type: "automation",
          id: automation._id,
          label: "Renamed triage",
        },
        triggeredBy: { type: "schedule" },
      }
      expect(captured).toEqual([expected, expected])
      expect(result.trigger.outputs.triggeredBy).toBeUndefined()
    })

    it("keeps the queued snapshot for non-reloaded runs and records no unknown origin", async () => {
      const appId = config.getDevWorkspaceId()
      const captured = captureLifecycleMetadata()

      await executeInThread({
        id: "app-run",
        data: {
          automation: basicAutomation({
            _id: "automation_snapshot",
            appId,
            name: "Holiday booking",
          }),
          event: { appId },
        },
      } as Job<AutomationData>)

      expect(captured).toEqual([
        expect.objectContaining({
          asset: {
            type: "automation",
            id: "automation_snapshot",
            label: "Holiday booking",
          },
          triggeredBy: undefined,
        }),
        expect.anything(),
      ])
    })
  })

  it("uses the queued automation definition for non-cron jobs", async () => {
    const prodAppId = config.getProdWorkspaceId()

    const initialAutomation = await context.doInWorkspaceContext(
      prodAppId,
      async () => sdk.automations.create(basicAutomation({ appId: prodAppId }))
    )

    const { id: _ignored, ...serverLogDefinition } =
      BUILTIN_ACTION_DEFINITIONS.SERVER_LOG as AutomationStep
    const serverLogStep: AutomationStep = {
      ...serverLogDefinition,
      id: "server-log-step",
      stepId: AutomationActionStepId.SERVER_LOG,
      inputs: { text: "updated definition" },
    }

    await context.doInWorkspaceContext(prodAppId, async () =>
      sdk.automations.update({
        ...initialAutomation,
        definition: {
          ...initialAutomation.definition,
          steps: [serverLogStep],
        },
      })
    )

    const job = {
      data: {
        automation: initialAutomation,
        event: {
          appId: prodAppId,
        },
      },
    } as Job<AutomationData>

    const result = await executeInThread(job)

    expect(result.steps[0].stepId).toBe(AutomationTriggerStepId.APP)
    const logStepResult = result.steps.find(
      step => step.stepId === AutomationActionStepId.SERVER_LOG
    )
    expect(logStepResult).toBeUndefined()
  })

  it("does not store automation logs for test runs", async () => {
    mockStoreLog.mockClear()
    const appId = config.getDevWorkspaceId()
    const job = {
      data: {
        isTestRun: true,
        automation: basicAutomation({ appId }),
        event: {
          appId,
        },
      },
    } as Job<AutomationData>

    await executeInThread(job, { isTestRun: true })

    expect(mockStoreLog).not.toHaveBeenCalled()
  })

  it("stops after a failed step by default", async () => {
    const appId = config.getDevWorkspaceId()

    const { id: _scriptId, ...scriptDefinition } =
      BUILTIN_ACTION_DEFINITIONS.EXECUTE_SCRIPT as AutomationStep
    const { id: _logId, ...serverLogDefinition } =
      BUILTIN_ACTION_DEFINITIONS.SERVER_LOG as AutomationStep

    const failingStep: AutomationStep = {
      ...scriptDefinition,
      id: "failing-step",
      stepId: AutomationActionStepId.EXECUTE_SCRIPT,
      inputs: { code: "return missingValue.map(x => x)" },
    }
    const skippedStep: AutomationStep = {
      ...serverLogDefinition,
      id: "skipped-step",
      stepId: AutomationActionStepId.SERVER_LOG,
      inputs: { text: "This should not run" },
    }

    const job = {
      data: {
        automation: basicAutomation({
          appId,
          definition: {
            trigger: {
              stepId: AutomationTriggerStepId.APP,
              name: "test",
              tagline: "test",
              icon: "test",
              description: "test",
              type: AutomationStepType.TRIGGER,
              inputs: {},
              id: "trigger",
              schema: {
                inputs: { properties: {} },
                outputs: { properties: {} },
              },
            },
            steps: [failingStep, skippedStep],
          },
        }),
        event: {
          appId,
        },
      },
    } as Job<AutomationData>

    const result = await executeInThread(job)

    expect(result.status).toBe(AutomationStatus.ERROR)
    expect(result.steps.find(step => step.id === failingStep.id)).toMatchObject(
      {
        outputs: {
          success: false,
        },
      }
    )
    expect(
      result.steps.find(step => step.id === skippedStep.id)
    ).toBeUndefined()
  })

  it("emits selected branch ID while branch children execute", async () => {
    const appId = config.getDevWorkspaceId()

    const branch1Id = "branch-1"
    const branch2Id = "branch-2"
    const branchStepId = "branch-step"
    const childStepId = "branch-child-step"

    const { id: _ignored, ...serverLogDefinition } =
      BUILTIN_ACTION_DEFINITIONS.SERVER_LOG as AutomationStep

    const branchStep: AutomationStep = {
      ...automations.steps.branch.definition,
      id: branchStepId,
      stepId: AutomationActionStepId.BRANCH,
      inputs: {
        branches: [
          { id: branch1Id, name: "Branch 1", condition: {} },
          { id: branch2Id, name: "Branch 2", condition: {} },
        ],
        children: {
          [branch1Id]: [
            {
              ...serverLogDefinition,
              id: childStepId,
              stepId: AutomationActionStepId.SERVER_LOG,
              inputs: { text: "child step" },
            },
          ],
          [branch2Id]: [],
        },
      },
    }

    const job = {
      data: {
        automation: basicAutomation({
          appId,
          definition: {
            trigger: {
              stepId: AutomationTriggerStepId.APP,
              name: "test",
              tagline: "test",
              icon: "test",
              description: "test",
              type: AutomationStepType.TRIGGER,
              inputs: {},
              id: "trigger",
              schema: {
                inputs: { properties: {} },
                outputs: { properties: {} },
              },
            },
            steps: [branchStep],
          },
        }),
        event: {
          appId,
        },
      },
    } as Job<AutomationData>

    const progressEvents: AutomationTestProgressEvent[] = []
    await executeInThread(job, {
      onProgress: event => progressEvents.push(event),
    })

    const branchEvents = progressEvents.filter(e => e.blockId === branchStepId)
    expect(branchEvents.length).toBeGreaterThan(0)

    const firstBranchEvent = branchEvents[0]
    expect(firstBranchEvent.status).toBe("running")

    expect(isAutomationStepResult(firstBranchEvent.result)).toBe(true)
    if (isAutomationStepResult(firstBranchEvent.result)) {
      expect(firstBranchEvent.result.outputs).toMatchObject({
        branchId: branch1Id,
      })
    }

    const firstBranchEventIndex = progressEvents.findIndex(
      e => e === firstBranchEvent
    )
    const firstChildRunningIndex = progressEvents.findIndex(
      e => e.blockId === childStepId && e.status === "running"
    )
    expect(firstChildRunningIndex).toBeGreaterThan(firstBranchEventIndex)
  })

  it("emits automationStepExecuted with source context when a step succeeds", async () => {
    jest.clearAllMocks()

    const appId = config.getDevWorkspaceId()

    const { id: _ignored, ...serverLogDefinition } =
      BUILTIN_ACTION_DEFINITIONS.SERVER_LOG as AutomationStep
    const serverLogStep: AutomationStep = {
      ...serverLogDefinition,
      id: "server-log-step",
      stepId: AutomationActionStepId.SERVER_LOG,
      inputs: { text: "hello" },
    }

    const job = {
      id: "server-log-job",
      data: {
        automation: basicAutomation({
          _id: "automation_server_log",
          appId,
          definition: {
            trigger: {
              stepId: AutomationTriggerStepId.APP,
              name: "test",
              tagline: "test",
              icon: "test",
              description: "test",
              type: AutomationStepType.TRIGGER,
              inputs: {},
              id: "trigger",
              schema: {
                inputs: { properties: {} },
                outputs: { properties: {} },
              },
            },
            steps: [serverLogStep],
          },
        }),
        event: { appId },
      },
    } as Job<AutomationData>

    await executeInThread(job)

    expect(events.action.automationStepExecuted).toHaveBeenCalledWith({
      stepId: AutomationActionStepId.SERVER_LOG,
      sourceType: "automation_run",
      sourceId: "server-log-job",
      automationId: "automation_server_log",
    })
    expect(events.action.automationStepFailed).not.toHaveBeenCalled()
    expect(
      jest.mocked(events.platformActions.enqueuePlatformActionSessionLifecycle)
        .mock.calls
    ).toEqual([
      [
        {
          sourceType: "automation_run",
          sourceId: "server-log-job",
          signal: "active",
        },
      ],
      [
        {
          sourceType: "automation_run",
          sourceId: "server-log-job",
          signal: "completed",
        },
      ],
    ])
  })

  it("uses an explicit event.runId as sourceId instead of the job id", async () => {
    jest.clearAllMocks()

    const appId = config.getDevWorkspaceId()

    const { id: _ignored, ...serverLogDefinition } =
      BUILTIN_ACTION_DEFINITIONS.SERVER_LOG as AutomationStep
    const serverLogStep: AutomationStep = {
      ...serverLogDefinition,
      id: "server-log-step",
      stepId: AutomationActionStepId.SERVER_LOG,
      inputs: { text: "hello" },
    }

    const job = {
      id: "new-transport-job-id",
      data: {
        automation: basicAutomation({
          _id: "automation_server_log_runid",
          appId,
          definition: {
            trigger: {
              stepId: AutomationTriggerStepId.APP,
              name: "test",
              tagline: "test",
              icon: "test",
              description: "test",
              type: AutomationStepType.TRIGGER,
              inputs: {},
              id: "trigger",
              schema: {
                inputs: { properties: {} },
                outputs: { properties: {} },
              },
            },
            steps: [serverLogStep],
          },
        }),
        event: { appId, runId: "original-run-id" },
      },
    } as Job<AutomationData>

    await executeInThread(job)

    expect(events.action.automationStepExecuted).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceId: "original-run-id",
      })
    )
  })

  it("emits automationStepFailed with ERROR when a step fails", async () => {
    jest.clearAllMocks()

    const appId = config.getDevWorkspaceId()

    const { id: _scriptId, ...scriptDefinition } =
      BUILTIN_ACTION_DEFINITIONS.EXECUTE_SCRIPT as AutomationStep
    const failingStep: AutomationStep = {
      ...scriptDefinition,
      id: "failing-step",
      stepId: AutomationActionStepId.EXECUTE_SCRIPT,
      inputs: { code: "return missingValue.map(x => x)" },
    }

    const job = {
      id: "failing-step-job",
      data: {
        automation: basicAutomation({
          _id: "automation_failing_step",
          appId,
          definition: {
            trigger: {
              stepId: AutomationTriggerStepId.APP,
              name: "test",
              tagline: "test",
              icon: "test",
              description: "test",
              type: AutomationStepType.TRIGGER,
              inputs: {},
              id: "trigger",
              schema: {
                inputs: { properties: {} },
                outputs: { properties: {} },
              },
            },
            steps: [failingStep],
          },
        }),
        event: { appId },
      },
    } as Job<AutomationData>

    await executeInThread(job)

    expect(events.action.automationStepFailed).toHaveBeenCalledWith(
      expect.objectContaining({
        stepId: AutomationActionStepId.EXECUTE_SCRIPT,
        reason: ActionFailureReason.ERROR,
        sourceType: "automation_run",
        sourceId: "failing-step-job",
        automationId: "automation_failing_step",
      })
    )
  })
})
