import { configs, context, events, roles } from "@budibase/backend-core"
import { mocks } from "@budibase/backend-core/tests"
import {
  Automation,
  AutomationResults,
  AutomationIOType,
  AutomationTriggerStepId,
  ConfigType,
  EmailTrigger,
  EmailTriggerAuthType,
  EmailTriggerInputs,
  FieldType,
  FilterCondition,
  LoopStepType,
  PermissionLevel,
  RowActionTriggerInputs,
  RowCreatedTriggerInputs,
  RowDeletedTriggerInputs,
  SettingsConfig,
  Table,
  WebhookTriggerInputs,
  isDidNotTriggerResponse,
  isBranchStep,
  isEmailTrigger,
} from "@budibase/types"
import {
  BUILTIN_ACTION_DEFINITIONS,
  TRIGGER_DEFINITIONS,
} from "../../../automations"
import * as emailAutomation from "../../../automations/email"
import {
  captureAutomationMessages,
  captureRunMetadata,
} from "../../../automations/tests/utilities"
import { createAutomationBuilder } from "../../../automations/tests/utilities/AutomationTestBuilder"
import sdk from "../../../sdk"
import { setEnv, withEnv } from "../../../environment"
import { basicTable } from "../../../tests/utilities/structures"
import TestConfiguration from "../../../tests/utilities/TestConfiguration"
import * as setup from "./utilities"
import {
  checkBuilderEndpoint,
  getAllTableRows,
  testAutomation,
} from "./utilities/TestFunctions"

jest.mock("../../../automations/email", () => ({
  ...jest.requireActual("../../../automations/email"),
  testConnection: jest.fn(),
}))

const MAX_RETRIES = 4
const testEmailConnectionMock = jest.mocked(emailAutomation.testConnection)
const hasWebhookSchemaUrl = (
  inputs: Automation["definition"]["trigger"]["inputs"]
): inputs is Pick<WebhookTriggerInputs, "schemaUrl"> => {
  if (!inputs || typeof inputs !== "object") {
    return false
  }

  return "schemaUrl" in inputs && typeof inputs.schemaUrl === "string"
}
const getWebhookSchemaUrl = (automation: Automation): string => {
  const inputs = automation.definition.trigger.inputs
  if (hasWebhookSchemaUrl(inputs)) {
    return inputs.schemaUrl
  }

  throw new Error("Webhook trigger schema URL was not generated.")
}

const {
  basicAutomation,
  newAutomation,
  automationTrigger,
  automationStep,
  collectAutomation,
  filterAutomation,
  updateRowAutomationWithFilters,
} = setup.structures

describe("/automations", () => {
  const config = new TestConfiguration()
  const bashDisabled = {
    status: 400,
    body: { message: "Invalid body - Bash automation steps are disabled" },
  }

  afterAll(() => {
    config.end()
  })

  beforeAll(async () => {
    await config.init()
  })

  beforeEach(() => {
    jest.clearAllMocks()
  })

  describe("logs", () => {
    it("searches production automation logs from the builder context", async () => {
      const { automation } = await config.api.automation.post(basicAutomation())
      await config.createAutomationLog(automation, config.getProdWorkspaceId())

      const logs = await config.api.automation.logSearch({
        automationId: automation._id,
      })

      expect(logs.data).toEqual([
        expect.objectContaining({
          automationId: automation._id,
        }),
      ])
    })
  })

  describe("get definitions", () => {
    it("returns a list of definitions for actions", async () => {
      const res = await config.api.automation.getActions()
      expect(Object.keys(res).length).not.toEqual(0)
    })

    it("returns a list of definitions for triggerInfo", async () => {
      const res = await config.api.automation.getTriggers()
      expect(Object.keys(res).length).not.toEqual(0)
    })

    it("returns all of the definitions in one", async () => {
      const { action, trigger } = await config.api.automation.getDefinitions()

      expect(Object.keys(action).length).toBeGreaterThanOrEqual(
        Object.keys(BUILTIN_ACTION_DEFINITIONS).length
      )
      expect(Object.keys(trigger).length).toEqual(
        Object.keys(TRIGGER_DEFINITIONS).length
      )
    })
  })

  describe("create", () => {
    it("rejects Bash steps when the flag is unset", async () => {
      const automation = createAutomationBuilder(config)
        .onAppAction()
        .bash({ command: "echo" })
        .build()

      await withEnv({ DANGEROUSLY_ENABLE_BASH_AUTOMATIONS: undefined }, () =>
        config.api.automation.post(automation, bashDisabled)
      )
    })

    it("rejects Bash steps inside a loop in a branch when the flag is unset", async () => {
      const automation = createAutomationBuilder(config)
        .onAppAction()
        .branch({
          activeBranch: {
            steps: builder =>
              builder.loopV2({
                option: LoopStepType.ARRAY,
                binding: [1],
                steps: loop => loop.bash({ command: "echo" }),
              }),
            condition: {},
          },
        })
        .build()

      await withEnv({ DANGEROUSLY_ENABLE_BASH_AUTOMATIONS: undefined }, () =>
        config.api.automation.post(automation, bashDisabled)
      )
    })

    it("creates an automation with no steps", async () => {
      const automationRequest = newAutomation({ steps: [] })
      const { message, automation } =
        await config.api.automation.post(automationRequest)

      expect(message).toEqual("Automation created successfully")
      expect(automation.name).toEqual(automationRequest.name)
      expect(automation._id).not.toEqual(null)
      expect(events.automation.created).toHaveBeenCalledTimes(1)
      expect(events.automation.stepCreated).not.toHaveBeenCalled()
    })

    it("creates an automation with steps", async () => {
      jest.clearAllMocks()

      const automationRequest = newAutomation({
        steps: [automationStep(), automationStep()],
      })
      const { message, automation } =
        await config.api.automation.post(automationRequest)

      expect(message).toEqual("Automation created successfully")
      expect(automation.name).toEqual(automationRequest.name)
      expect(automation._id).not.toEqual(null)
      expect(events.automation.created).toHaveBeenCalledTimes(1)
      expect(events.automation.stepCreated).toHaveBeenCalledTimes(2)
    })

    it("allows creating a second automation with a duplicate name", async () => {
      const name = "Duplicate Automation Name"
      await config.api.automation.post(
        basicAutomation({
          name,
        })
      )

      const { automation } = await config.api.automation.post(
        basicAutomation({
          name,
        })
      )

      expect(automation.name).toEqual(name)
    })

    it("Should ensure you can't have a branch as not a last step", async () => {
      const automation = createAutomationBuilder(config)
        .onAppAction()
        .branch({
          activeBranch: {
            steps: stepBuilder =>
              stepBuilder.serverLog({ text: "Active user" }),
            condition: {
              equal: { "trigger.fields.status": "active" },
            },
          },
        })
        .serverLog({ text: "Inactive user" })
        .build()

      await config.api.automation.post(automation, {
        status: 400,
        body: {
          message:
            "Invalid body - Branch steps are only allowed as the last step",
        },
      })
    })

    it("Should check validation on an automation that has a branch step with no children", async () => {
      const automation = createAutomationBuilder(config)
        .onAppAction()
        .branch({})
        .serverLog({ text: "Inactive user" })
        .build()

      await config.api.automation.post(automation, {
        status: 400,
        body: {
          message:
            'Invalid body - "definition.steps[0].inputs.branches" must contain at least 1 items',
        },
      })
    })

    it("allows a branch step with empty conditions", async () => {
      const automation = createAutomationBuilder(config)
        .onAppAction()
        .branch({
          activeBranch: {
            steps: stepBuilder =>
              stepBuilder.serverLog({ text: "Active user" }),
            condition: {},
          },
        })
        .build()

      const { message } = await config.api.automation.post(automation)

      expect(message).toEqual("Automation created successfully")
    })

    it("allows a branch step with empty condition UI", async () => {
      const automation = createAutomationBuilder(config)
        .onAppAction()
        .branch({
          activeBranch: {
            steps: stepBuilder =>
              stepBuilder.serverLog({ text: "Active user" }),
            condition: {},
          },
        })
        .build()
      const [step] = automation.definition.steps
      if (!isBranchStep(step)) {
        throw new Error("Expected branch step")
      }
      step.inputs.branches[0].conditionUI = null

      const { message } = await config.api.automation.post(automation)

      expect(message).toEqual("Automation created successfully")
    })

    it("Should check validation on an branch that has a condition that is not valid", async () => {
      const automation = createAutomationBuilder(config)
        .onAppAction()
        .branch({
          activeBranch: {
            steps: stepBuilder =>
              stepBuilder.serverLog({ text: "Active user" }),
            condition: {},
          },
        })
        .serverLog({ text: "Inactive user" })
        .build()
      const [step] = automation.definition.steps
      if (!isBranchStep(step)) {
        throw new Error("Expected branch step")
      }
      const invalidAutomation = {
        ...automation,
        definition: {
          ...automation.definition,
          steps: [
            {
              ...step,
              inputs: {
                ...step.inputs,
                branches: [
                  {
                    ...step.inputs.branches[0],
                    condition: {
                      INCORRECT: { "trigger.fields.status": "active" },
                    },
                  },
                ],
              },
            },
          ],
        },
      }

      const response = await config
        .request!.post("/api/automations")
        .send(invalidAutomation)
        .set(config.defaultHeaders())
        .expect(400)
        .expect("Content-Type", /json/)

      expect(response.body.message).toEqual(
        'Invalid body - "definition.steps[0].inputs.branches[0].condition.INCORRECT" is not allowed'
      )
    })

    it("should apply authorization to endpoint", async () => {
      const automation = newAutomation()
      await checkBuilderEndpoint({
        config,
        method: "POST",
        url: `/api/automations`,
        body: automation,
      })
    })
  })

  describe("find", () => {
    it("should be able to find the automation", async () => {
      const automation = await config.createAutomation()
      const { _id, _rev } = await config.api.automation.get(automation._id!)
      expect(_id).toEqual(automation._id)
      expect(_rev).toEqual(automation._rev)
    })
  })

  describe("run", () => {
    let oldConfig: SettingsConfig
    beforeAll(async () => {
      await context.doInTenant(config.getTenantId(), async () => {
        oldConfig = await configs.getSettingsConfigDoc()

        const settings: SettingsConfig = {
          _id: oldConfig._id,
          _rev: oldConfig._rev,
          type: ConfigType.SETTINGS,
          config: {
            platformUrl: "https://example.com",
            logoUrl: "https://example.com/logo.png",
            company: "Test Company",
          },
        }
        const saved = await configs.save(settings)
        oldConfig._rev = saved.rev
      })
    })

    afterAll(async () => {
      await context.doInTenant(config.getTenantId(), async () => {
        await configs.save(oldConfig)
      })
    })

    it("should be able to access platformUrl, logoUrl and company in the automation", async () => {
      const result = await createAutomationBuilder(config)
        .onAppAction()
        .serverLog({
          text: "{{ settings.url }}",
        })
        .serverLog({
          text: "{{ settings.logo }}",
        })
        .serverLog({
          text: "{{ settings.company }}",
        })
        .test({ fields: {} })

      expect(result.steps[0].outputs.message).toEndWith("https://example.com")
      expect(result.steps[1].outputs.message).toEndWith(
        "https://example.com/logo.png"
      )
      expect(result.steps[2].outputs.message).toEndWith("Test Company")
    })
  })

  describe("test authorization", () => {
    describe.each([
      { caller: "BASIC", publicExecute: false, anonymous: false, status: 403 },
      {
        caller: "BASIC with public execution",
        publicExecute: true,
        anonymous: false,
        status: 403,
      },
      {
        caller: "anonymous with public execution",
        publicExecute: true,
        anonymous: true,
        status: 403,
      },
    ])("$caller", ({ publicExecute, anonymous, status }) => {
      it.each([
        { method: "post", path: "test", userAgent: undefined },
        { method: "post", path: "test", userAgent: "x" },
        { method: "post", path: "test?async=true", userAgent: "" },
        { method: "get", path: "test/status", userAgent: undefined },
        { method: "get", path: "test/status", userAgent: "x" },
        { method: "get", path: "test/status", userAgent: "" },
      ] as const)(
        "denies $method $path with User-Agent $userAgent",
        async ({ method, path, userAgent }) => {
          const table = await config.createTable()
          const runner = await createAutomationBuilder(config)
            .onAppAction()
            .createRow({ row: { tableId: table._id!, name: "unauthorized" } })
            .save({ disabled: true })

          if (publicExecute) {
            await config.api.permission.add({
              roleId: roles.BUILTIN_ROLE_IDS.PUBLIC,
              resourceId: runner.automation._id!,
              level: PermissionLevel.EXECUTE,
            })
          }

          const headers = anonymous
            ? config.publicHeaders({ prodApp: false })
            : await config.login({
                roleId: roles.BUILTIN_ROLE_IDS.BASIC,
                userId: "automation-test-user@example.com",
                builder: false,
                prodApp: false,
              })
          const url = `/api/automations/${runner.automation._id}/${path}`
          const request = config.request![method](url).set(headers)
          if (userAgent === undefined) {
            request.unset("User-Agent")
          } else {
            request.set("User-Agent", userAgent)
          }
          if (method === "post") {
            request.send({ fields: {} })
          }

          await request.expect(status)
          expect(await config.api.row.fetch(table._id!)).toEqual([])
        }
      )
    })

    it.each([false, true])(
      "allows builders to test disabled automations and read progress with async=%s",
      async isAsync => {
        const table = await config.createTable()
        const runner = await createAutomationBuilder(config)
          .onAppAction()
          .createRow({ row: { tableId: table._id!, name: "builder test" } })
          .save({ disabled: true })
        const completed = new Promise<void>(resolve => {
          jest
            .mocked(events.automation.tested)
            .mockImplementationOnce(async () => {
              resolve()
            })
        })

        await config
          .request!.post(`/api/automations/${runner.automation._id}/test`)
          .set(config.defaultHeaders())
          .send({ fields: {}, async: isAsync })
          .expect(isAsync ? 202 : 200)
        await completed
        const response = await config
          .request!.get(`/api/automations/${runner.automation._id}/test/status`)
          .set(config.defaultHeaders({ "User-Agent": "x" }))
          .expect(200)

        expect(response.body).toMatchObject({ completed: true })
        expect(await config.api.row.fetch(table._id!)).toEqual([
          expect.objectContaining({ name: "builder test" }),
        ])
      }
    )
  })

  describe("test", () => {
    it("rejects preview role selection by non-builders", async () => {
      const runner = await createAutomationBuilder(config)
        .onAppAction()
        .serverLog({ text: "ran" })
        .save()
      await config.api.permission.add({
        roleId: roles.BUILTIN_ROLE_IDS.BASIC,
        resourceId: runner.automation._id!,
        level: PermissionLevel.EXECUTE,
      })
      const headers = await config.login({
        roleId: roles.BUILTIN_ROLE_IDS.BASIC,
        userId: "automation-test-user@example.com",
        builder: false,
        prodApp: false,
      })

      await config.withHeaders(headers, async () => {
        await config.api.automation.test(
          runner.automation._id!,
          {
            fields: {},
            previewRoleId: roles.BUILTIN_ROLE_IDS.ADMIN,
          },
          {
            status: 403,
            body: {
              message: "Builder access required",
            },
          }
        )
      })
    })

    it("rejects non-string preview roles", async () => {
      const runner = await createAutomationBuilder(config)
        .onAppAction()
        .serverLog({ text: "ran" })
        .save()

      const response = await config
        .request!.post(`/api/automations/${runner.automation._id}/test`)
        .send({ fields: {}, previewRoleId: 123 })
        .set(config.defaultHeaders())
        .expect(400)

      expect(response.body).toMatchObject({
        message: "Preview role must be a string",
      })
    })

    it("runs with the selected preview role", async () => {
      const result = await createAutomationBuilder(config)
        .onAppAction()
        .serverLog({ text: "{{ [user].[roleId] }}" })
        .test({
          fields: {},
          previewRoleId: roles.BUILTIN_ROLE_IDS.BASIC,
        })

      expect(result.steps[0].outputs.message).toEndWith(
        roles.BUILTIN_ROLE_IDS.BASIC
      )
    })

    it("rejects on-demand tests when the preview role cannot execute the automation", async () => {
      const runner = await createAutomationBuilder(config)
        .onAppAction()
        .serverLog({ text: "ran" })
        .save()

      await config.api.automation.test(
        runner.automation._id!,
        {
          fields: {},
          previewRoleId: roles.BUILTIN_ROLE_IDS.PUBLIC,
        },
        {
          status: 400,
          body: {
            message:
              "The selected role does not have permission to run this automation",
          },
        }
      )
    })

    it("rejects basic previews when the automation is restricted to admin", async () => {
      const runner = await createAutomationBuilder(config)
        .onAppAction()
        .serverLog({ text: "ran" })
        .save()

      await config.api.permission.add({
        roleId: roles.BUILTIN_ROLE_IDS.ADMIN,
        resourceId: runner.automation._id!,
        level: PermissionLevel.EXECUTE,
      })

      await config.api.automation.test(
        runner.automation._id!,
        {
          fields: {},
          previewRoleId: roles.BUILTIN_ROLE_IDS.BASIC,
        },
        {
          status: 400,
          body: {
            message:
              "The selected role does not have permission to run this automation",
          },
        }
      )
    })

    it("allows on-demand tests as public when execute permission is public", async () => {
      const runner = await createAutomationBuilder(config)
        .onAppAction()
        .serverLog({ text: "{{ [user].[roleId] }}" })
        .save()

      await config.api.permission.add({
        roleId: roles.BUILTIN_ROLE_IDS.PUBLIC,
        resourceId: runner.automation._id!,
        level: PermissionLevel.EXECUTE,
      })

      const result = await runner.test({
        fields: {},
        previewRoleId: roles.BUILTIN_ROLE_IDS.PUBLIC,
      })

      expect(result.steps[0].outputs.message).toEndWith(
        roles.BUILTIN_ROLE_IDS.PUBLIC
      )
    })

    it("does not apply execute permission to non on-demand test runs", async () => {
      const table = await config.createTable()
      const result = await createAutomationBuilder(config)
        .onRowSaved({ tableId: table._id! })
        .serverLog({ text: "{{ [user].[roleId] }}" })
        .test({
          row: { tableId: table._id },
          id: "ro_test",
          revision: "1-test",
          previewRoleId: roles.BUILTIN_ROLE_IDS.PUBLIC,
        })

      expect(result.steps[0].outputs.message).toEndWith(
        roles.BUILTIN_ROLE_IDS.PUBLIC
      )
    })

    it("tests the automation successfully", async () => {
      let table = await config.createTable()
      let automation = newAutomation()
      const triggerInputs = automation.definition.trigger
        .inputs as RowCreatedTriggerInputs
      triggerInputs.tableId = table._id!

      automation.definition.steps[0].inputs = {
        row: {
          name: "{{trigger.row.name}}",
          description: "{{trigger.row.description}}",
          tableId: table._id,
        },
      }
      automation.appId = config.getDevWorkspaceId()
      automation = await config.createAutomation(automation)
      await setup.delay(500)
      const res = await testAutomation(config, automation, {
        row: {
          name: "Test",
          description: "TEST",
        },
      })
      expect(events.automation.tested).toHaveBeenCalledTimes(1)
      // this looks a bit mad but we don't actually have a way to wait for a response from the automation to
      // know that it has finished all of its actions - this is currently the best way
      // also when this runs in CI it is very temper-mental so for now trying to make run stable by repeating until it works
      // TODO: update when workflow logs are a thing
      for (let tries = 0; tries < MAX_RETRIES; tries++) {
        expect(res.body).toBeDefined()
        await setup.delay(500)
        let elements = await getAllTableRows(config)
        // don't test it unless there are values to test
        if (elements.length >= 1) {
          expect(elements[0].name).toEqual("Test")
          expect(elements[0].description).toEqual("TEST")
          return
        }
      }
      throw "Failed to find the rows"
    })

    it("should be able to test a disabled automation", async () => {
      const { automation } = await config.api.automation.post(
        collectAutomation({ disabled: true })
      )

      await config.api.automation.test(automation._id!, {
        fields: {},
      })

      expect(sdk.automations.utils.checkForCollectStep(automation)).toEqual(
        true
      )
    })
  })

  describe("trigger", () => {
    it.each([false, true])(
      "allows permitted published app triggers with anonymous=%s",
      async anonymous => {
        mocks.licenses.useSyncAutomations()
        const runner = await createAutomationBuilder(config)
          .onAppAction()
          .collect({ collection: "allowed" })
          .save()
        if (anonymous) {
          await config.api.permission.add({
            roleId: roles.BUILTIN_ROLE_IDS.PUBLIC,
            resourceId: runner.automation._id!,
            level: PermissionLevel.EXECUTE,
          })
        }
        await config.api.workspace.publish()
        const headers = anonymous
          ? config.publicHeaders()
          : await config.login({
              roleId: roles.BUILTIN_ROLE_IDS.BASIC,
              userId: "automation-trigger-user@example.com",
              builder: false,
              prodApp: true,
            })

        const response = await config
          .request!.post(`/api/automations/${runner.automation._id}/trigger`)
          .set(headers)
          .send({ fields: {} })
          .expect(200)

        expect(response.body).toEqual({ success: true, value: "allowed" })
      }
    )

    it("triggers an asynchronous automation in dev", async () => {
      const { automation } = await config.api.automation.post(newAutomation())
      await config.api.automation.trigger(
        automation._id!,
        {
          fields: {},
          timeout: 1000,
        },
        {
          status: 200,
          body: {
            message: `Automation ${automation._id} has been triggered.`,
          },
        }
      )
    })

    it.each([
      { branch: "collect", expected: { success: true, value: "branch value" } },
      { branch: "log", expected: { success: true } },
      { branch: "stop", expected: { success: true } },
      { branch: "error", expected: { success: false } },
    ])(
      "returns a response for the $branch branch",
      async ({ branch, expected }) => {
        mocks.licenses.useSyncAutomations()
        const { automation } = await createAutomationBuilder(config)
          .onAppAction({ fields: { branch: AutomationIOType.STRING } })
          .branch({
            collected: {
              condition: {
                equal: { "{{ trigger.fields.branch }}": "collect" },
              },
              steps: builder => builder.collect({ collection: "branch value" }),
            },
            uncollected: {
              condition: { equal: { "{{ trigger.fields.branch }}": "log" } },
              steps: builder => builder.serverLog({ text: "Branch completed" }),
            },
            stopped: {
              condition: { equal: { "{{ trigger.fields.branch }}": "stop" } },
              steps: builder =>
                builder.filter({
                  field: 1,
                  condition: FilterCondition.EQUAL,
                  value: 2,
                }),
            },
            failed: {
              condition: { equal: { "{{ trigger.fields.branch }}": "error" } },
              steps: builder =>
                builder.executeScript({
                  code: "throw new Error('Branch failed')",
                }),
            },
          })
          .save()

        await config.api.automation.trigger(
          automation._id!,
          { fields: { branch }, timeout: 10 },
          {
            status: 200,
            body: expected,
          }
        )

        const response = await config.doInContext(
          config.getDevWorkspaceId(),
          () =>
            sdk.automations.execution.trigger(automation._id!, { branch }, 10)
        )
        expect(response).toEqual(expected)
      }
    )

    it("triggers a synchronous automation", async () => {
      mocks.licenses.useSyncAutomations()
      const { automation } =
        await config.api.automation.post(collectAutomation())
      await config.api.automation.trigger(
        automation._id!,
        {
          fields: {},
          timeout: 1000,
        },
        {
          status: 200,
          body: {
            success: true,
            value: [1, 2, 3],
          },
        }
      )
    })

    it("attributes a synchronous trigger to the authenticated user", async () => {
      mocks.licenses.useSyncAutomations()
      const { automation } =
        await config.api.automation.post(collectAutomation())

      const metadata = await captureRunMetadata(() =>
        config.api.automation.trigger(automation._id!, {
          fields: {},
          timeout: 1000,
        })
      )

      const { _id, firstName, lastName } = config.getUser()
      const runs = metadata.filter(run => run?.asset?.id === automation._id)
      expect(runs.map(run => run?.triggeredBy)).toEqual([
        { type: "user", id: _id, label: `${firstName} ${lastName}` },
      ])
    })

    it("ignores a client-supplied origin on an asynchronous trigger", async () => {
      const { automation } = await config.api.automation.post(newAutomation())
      const request = {
        fields: {},
        timeout: 1000,
        triggeredBy: { type: "schedule" },
      }

      const messages = await captureAutomationMessages(automation, () =>
        config.api.automation.trigger(automation._id!, request)
      )

      expect(messages).toHaveLength(1)
      expect(messages[0].data.event.triggeredBy).toEqual(
        expect.objectContaining({ type: "user", id: config.getUser()._id })
      )
    })

    it("should throw an error when attempting to trigger a disabled automation", async () => {
      mocks.licenses.useSyncAutomations()
      const { automation } = await config.api.automation.post(
        collectAutomation({ disabled: true })
      )

      await config.api.automation.trigger(
        automation._id!,
        {
          fields: {},
          timeout: 1000,
        },
        {
          status: 400,
          body: {
            message: "Automation is disabled",
          },
        }
      )
    })

    it("triggers an asynchronous automation", async () => {
      const { automation } = await config.api.automation.post(newAutomation())
      await config.publish()

      await config.withProdApp(() =>
        config.api.automation.trigger(
          automation._id!,
          {
            fields: {},
            timeout: 1000,
          },
          {
            status: 200,
            body: {
              message: `Automation ${automation._id} has been triggered.`,
            },
          }
        )
      )
    })
  })

  describe("update", () => {
    describe("when Bash is disabled", () => {
      let restoreEnv: () => void

      beforeAll(() => {
        restoreEnv = setEnv({ DANGEROUSLY_ENABLE_BASH_AUTOMATIONS: undefined })
      })

      afterAll(() => restoreEnv())

      const saveWithBash = async () => {
        const automation = createAutomationBuilder(config)
          .onAppAction()
          .serverLog({ text: "Before" })
          .bash({ command: "echo" })
          .bash({ command: "echo", args: ["hello"] })
          .build({ disabled: false })

        return withEnv(
          { SELF_HOSTED: "1", DANGEROUSLY_ENABLE_BASH_AUTOMATIONS: "true" },
          () => config.api.automation.post(automation)
        )
      }

      it("stops an automation with multiple saved Bash steps", async () => {
        const { automation } = await saveWithBash()
        await config.api.automation.update({ ...automation, disabled: true })

        const saved = await config.api.automation.get(automation._id!)
        expect(saved.disabled).toBe(true)
        expect(saved.definition.steps).toEqual(automation.definition.steps)
      })

      it("saves edits to other steps through POST", async () => {
        const { automation } = await saveWithBash()
        automation.definition.steps[0].inputs = { text: "After" }
        const { automation: saved } =
          await config.api.automation.post(automation)

        expect(saved.definition.steps).toEqual(automation.definition.steps)
      })

      it("removes saved Bash steps one at a time", async () => {
        const { automation } = await saveWithBash()
        const [log, , bash] = automation.definition.steps
        automation.definition.steps = [log, bash]
        const { automation: saved } =
          await config.api.automation.update(automation)

        expect(saved.definition.steps).toEqual([log, bash])
      })

      it("rejects a duplicate Bash step even with the same ID", async () => {
        const { automation } = await saveWithBash()
        automation.definition.steps.push(automation.definition.steps[1])

        await config.api.automation.update(automation, bashDisabled)
      })

      it("restores a deleted automation but blocks its Bash steps at runtime", async () => {
        const { automation } = await saveWithBash()
        await config.api.automation.delete(automation)
        const { automation: restored } = await config.api.automation.update({
          ...automation,
          _rev: undefined,
        })

        const result = await config.api.automation.test(restored._id!, {
          fields: {},
        })
        expect(restored.definition.steps).toEqual(automation.definition.steps)
        expect(result).toHaveProperty(
          "steps[2].outputs.error",
          "Error: Bash automation steps are disabled"
        )
      })

      it.each([{ command: "date" }, { command: "echo", args: ["changed"] }])(
        "saves changes to existing Bash inputs %j",
        async inputs => {
          const { automation } = await saveWithBash()
          automation.definition.steps[1].inputs = inputs

          await config.api.automation.update(automation)

          const saved = await config.api.automation.get(automation._id!)
          expect(saved.definition.steps[1].inputs).toEqual(inputs)
        }
      )

      it("rejects replacing a saved Bash step with a new one inside a loop", async () => {
        const { automation } = await saveWithBash()
        const loop = createAutomationBuilder(config)
          .onAppAction()
          .loopV2({
            option: LoopStepType.ARRAY,
            binding: [1],
            steps: builder => builder.bash({ command: "echo" }),
          })
          .build()
        automation.definition.steps.splice(1, 1, ...loop.definition.steps)

        await config.api.automation.update(automation, bashDisabled)
      })
    })

    it("updates a automations name", async () => {
      const { automation } = await config.api.automation.post(basicAutomation())
      automation.name = "Updated Name 1"
      jest.clearAllMocks()

      const { automation: updatedAutomation, message } =
        await config.api.automation.update(automation)

      expect(updatedAutomation._id).toEqual(automation._id)
      expect(updatedAutomation._rev).toBeDefined()
      expect(updatedAutomation._rev).not.toEqual(automation._rev)

      expect(updatedAutomation.name).toEqual("Updated Name 1")
      expect(message).toEqual(
        `Automation ${automation._id} updated successfully.`
      )

      expect(events.automation.created).not.toHaveBeenCalled()
      expect(events.automation.stepCreated).not.toHaveBeenCalled()
      expect(events.automation.stepDeleted).not.toHaveBeenCalled()
      expect(events.automation.triggerUpdated).not.toHaveBeenCalled()
    })

    it("updates a automations name using POST request", async () => {
      const { automation } = await config.api.automation.post(basicAutomation())
      automation.name = "Updated Name 2"
      jest.clearAllMocks()

      // the POST request will defer to the update when an id has been supplied.
      const { automation: updatedAutomation, message } =
        await config.api.automation.post(automation)

      expect(updatedAutomation._id).toEqual(automation._id)
      expect(updatedAutomation._rev).toBeDefined()
      expect(updatedAutomation._rev).not.toEqual(automation._rev)

      expect(updatedAutomation.name).toEqual("Updated Name 2")
      expect(message).toEqual(
        `Automation ${automation._id} updated successfully.`
      )

      expect(events.automation.created).not.toHaveBeenCalled()
      expect(events.automation.stepCreated).not.toHaveBeenCalled()
      expect(events.automation.stepDeleted).not.toHaveBeenCalled()
      expect(events.automation.triggerUpdated).not.toHaveBeenCalled()
    })

    it("updates an automation trigger", async () => {
      const { automation } = await config.api.automation.post(newAutomation())
      automation.definition.trigger = automationTrigger(
        TRIGGER_DEFINITIONS.WEBHOOK
      )
      jest.clearAllMocks()

      const { automation: updatedAutomation } =
        await config.api.automation.update(automation)

      expect(events.automation.created).not.toHaveBeenCalled()
      expect(events.automation.stepCreated).not.toHaveBeenCalled()
      expect(events.automation.stepDeleted).not.toHaveBeenCalled()
      expect(events.automation.triggerUpdated).toHaveBeenCalledTimes(1)

      expect(getWebhookSchemaUrl(updatedAutomation)).toMatch(
        new RegExp(
          `^api/webhooks/schema/${config.getDevWorkspaceId()}/wh_[^/]+/[^/]+$`
        )
      )
    })

    it("adds automation steps", async () => {
      const { automation } = await config.api.automation.post(newAutomation())
      automation.definition.steps.push(automationStep())
      automation.definition.steps.push(automationStep())
      jest.clearAllMocks()

      await config.api.automation.update(automation)

      expect(events.automation.stepCreated).toHaveBeenCalledTimes(2)
      expect(events.automation.created).not.toHaveBeenCalled()
      expect(events.automation.stepDeleted).not.toHaveBeenCalled()
      expect(events.automation.triggerUpdated).not.toHaveBeenCalled()
    })

    it("removes automation steps", async () => {
      const { automation } = await config.api.automation.post(newAutomation())
      automation.definition.steps = []
      jest.clearAllMocks()

      await config.api.automation.update(automation)

      expect(events.automation.stepDeleted).toHaveBeenCalledTimes(1)
      expect(events.automation.stepCreated).not.toHaveBeenCalled()
      expect(events.automation.created).not.toHaveBeenCalled()
      expect(events.automation.triggerUpdated).not.toHaveBeenCalled()
    })

    it("adds and removes automation steps", async () => {
      const { automation } = await config.api.automation.post(newAutomation())
      automation.definition.steps = [automationStep(), automationStep()]
      jest.clearAllMocks()

      await config.api.automation.update(automation)

      expect(events.automation.stepCreated).toHaveBeenCalledTimes(2)
      expect(events.automation.stepDeleted).toHaveBeenCalledTimes(1)
      expect(events.automation.created).not.toHaveBeenCalled()
      expect(events.automation.triggerUpdated).not.toHaveBeenCalled()
    })

    it("can update an input field", async () => {
      const { automation } = await createAutomationBuilder(config)
        .onRowDeleted({ tableId: "tableId" })
        .serverLog({ text: "test" })
        .save()

      const triggerInputs = automation.definition.trigger
        .inputs as RowDeletedTriggerInputs

      triggerInputs.tableId = "newTableId"
      const { automation: updatedAutomation } =
        await config.api.automation.update(automation)

      const updatedTriggerInputs = updatedAutomation.definition.trigger
        .inputs as RowDeletedTriggerInputs

      expect(updatedTriggerInputs.tableId).toEqual("newTableId")
    })

    it("cannot update a readonly field", async () => {
      const { automation } = await createAutomationBuilder(config)
        .onRowAction({ tableId: "tableId", rowActionId: "someId" })
        .serverLog({ text: "test" })
        .save()

      const triggerInputs = automation.definition.trigger
        .inputs as RowActionTriggerInputs
      triggerInputs.tableId = "newTableId"
      await config.api.automation.update(automation, {
        status: 400,
        body: {
          message: "Field tableId is readonly and it cannot be modified",
        },
      })
    })

    it("allows updating an automation to use a duplicate name", async () => {
      const { automation: first } = await config.api.automation.post(
        basicAutomation({
          name: "Existing Automation Name",
        })
      )
      const { automation: second } = await config.api.automation.post(
        basicAutomation({
          name: "Second Automation Name",
        })
      )

      second.name = first.name

      const { automation: updated } = await config.api.automation.update(second)
      expect(updated.name).toEqual(first.name)
    })

    it("rejects updates with more than 12 sticky notes", async () => {
      const { automation } = await config.api.automation.post(basicAutomation())
      automation.uiTree = {
        stickyNotes: Array.from({ length: 13 }, (_, index) => ({
          id: `note-${index}`,
          title: "Note",
          text: "",
          x: 100,
          y: 100,
        })),
      }

      await config.api.automation.update(automation, {
        status: 400,
        body: {
          message: "Automations cannot have more than 12 sticky notes",
        },
      })
    })
  })

  describe("fetch", () => {
    it("return all the automations for an instance", async () => {
      const { automation: automation1 } =
        await config.api.automation.post(newAutomation())
      const { automation: automation2 } =
        await config.api.automation.post(newAutomation())
      const { automation: automation3 } =
        await config.api.automation.post(newAutomation())

      const { automations } = await config.api.automation.fetch()
      expect(automations).toEqual(
        expect.arrayContaining([automation1, automation2, automation3])
      )
    })

    it("should apply authorization to endpoint", async () => {
      await checkBuilderEndpoint({
        config,
        method: "GET",
        url: `/api/automations`,
      })
    })
  })

  describe("destroy", () => {
    it("deletes a automation by its ID", async () => {
      const { automation } = await config.api.automation.post(newAutomation())
      const { id } = await config.api.automation.delete(automation)

      expect(id).toEqual(automation._id)
      expect(events.automation.deleted).toHaveBeenCalledTimes(1)
    })

    it("cannot delete a row action automation", async () => {
      const { automation } = await config.api.automation.post(
        setup.structures.rowActionAutomation()
      )

      await config.api.automation.delete(automation, {
        status: 422,
        body: {
          message: "Row actions automations cannot be deleted",
          status: 422,
        },
      })

      expect(events.automation.deleted).not.toHaveBeenCalled()
    })

    it("should apply authorization to endpoint", async () => {
      const automation = await config.createAutomation()
      await checkBuilderEndpoint({
        config,
        method: "DELETE",
        url: `/api/automations/${automation._id}/${automation._rev}`,
      })
    })
  })

  describe("checkForCollectStep", () => {
    it("should return true if a collect step exists in an automation", async () => {
      const { automation } =
        await config.api.automation.post(collectAutomation())
      expect(sdk.automations.utils.checkForCollectStep(automation)).toEqual(
        true
      )
    })

    it("should return false if a collect step does not exist in an automation", async () => {
      const { automation } = await config.api.automation.post(newAutomation())
      expect(sdk.automations.utils.checkForCollectStep(automation)).toEqual(
        false
      )
    })
  })

  describe("Update Row Old / New Row comparison", () => {
    it.each([
      { oldCity: "asdsadsadsad", newCity: "new" },
      { oldCity: "Belfast", newCity: "Belfast" },
    ])(
      "triggers an update row automation and compares new to old rows with old city '%s' and new city '%s'",
      async ({ oldCity, newCity }) => {
        let table = await config.api.table.save(basicTable())

        const { automation } = await config.api.automation.post(
          filterAutomation({
            definition: {
              trigger: {
                inputs: {
                  tableId: table._id,
                },
              },
              steps: [
                {
                  inputs: {
                    condition: FilterCondition.EQUAL,
                    field: "{{ trigger.row.City }}",
                    value: "{{ trigger.oldRow.City }}",
                  },
                },
              ],
            },
          })
        )

        const response = await config.api.automation.test(automation._id!, {
          fields: {},
          oldRow: {
            City: oldCity,
          },
          row: {
            City: newCity,
          },
        })

        if (isDidNotTriggerResponse(response)) {
          throw new Error("Automation did not trigger")
        }

        const results: AutomationResults = response as AutomationResults

        const expectedResult = oldCity === newCity
        expect(results.steps[1].outputs.result).toEqual(expectedResult)
      }
    )
  })
  describe("Automation Update / Creator row trigger filtering", () => {
    let table: Table

    beforeAll(async () => {
      table = await config.api.table.save(
        basicTable(undefined, {
          name: "table",
          type: "table",
          schema: {
            Approved: {
              name: "Approved",
              type: FieldType.BOOLEAN,
            },
          },
        })
      )
    })

    const testCases = [
      {
        description: "should run when Approved changes from false to true",
        filters: {
          equal: { "1:Approved": true },
        },
        row: { Approved: "true" },
        oldRow: { Approved: "false" },
        expectToRun: true,
      },
      {
        description: "should run when Approved is true in both old and new row",
        filters: { equal: { "1:Approved": true } },
        row: { Approved: "true" },
        oldRow: { Approved: "true" },
        expectToRun: true,
      },

      {
        description:
          "should run when a contains filter matches the correct options",
        filters: {
          contains: { "1:opts": ["Option 1", "Option 3"] },
        },
        row: { opts: ["Option 1", "Option 3"] },
        oldRow: { opts: ["Option 3"] },
        expectToRun: true,
      },
      {
        description:
          "should not run when opts doesn't contain any specified option",
        filters: {
          contains: { "1:opts": ["Option 1", "Option 2"] },
        },
        row: { opts: ["Option 3", "Option 4"] },
        oldRow: { opts: ["Option 3", "Option 4"] },
        expectToRun: false,
      },
    ]

    it.each(testCases)(
      "$description",
      async ({ filters, row, oldRow, expectToRun }) => {
        let req = updateRowAutomationWithFilters(
          config.getDevWorkspaceId(),
          table._id!
        )
        req.definition.trigger.inputs = {
          tableId: table._id,
          filters,
        }

        const { automation } = await config.api.automation.post(req)
        const res = await config.api.automation.test(automation._id!, {
          fields: {},
          oldRow: {
            tableId: table._id,
            ...oldRow,
          },
          row: {
            tableId: table._id,
            ...row,
          },
        })

        if (isDidNotTriggerResponse(res)) {
          expect(expectToRun).toEqual(false)
        } else {
          const results: AutomationResults = res as AutomationResults
          expect(results.steps[1].outputs.success).toEqual(expectToRun)
        }
      }
    )
  })

  describe("email trigger secrets", () => {
    beforeEach(() => {
      testEmailConnectionMock.mockReset()
      testEmailConnectionMock.mockResolvedValue()
    })

    const ensureEmailTrigger = (
      trigger?: Automation["definition"]["trigger"]
    ): EmailTrigger => {
      if (!trigger || !isEmailTrigger(trigger)) {
        throw new Error("Expected email trigger")
      }
      return trigger
    }

    const buildEmailAutomation = (password = "imap-secret") => {
      const trigger: EmailTrigger = {
        ...automationTrigger(TRIGGER_DEFINITIONS.EMAIL),
        stepId: AutomationTriggerStepId.EMAIL,
        inputs: {
          host: "imap.gmail.com",
          port: 993,
          secure: true,
          username: "dom",
          password,
          mailbox: "dom",
        } satisfies EmailTriggerInputs,
      }
      return newAutomation({
        trigger,
        steps: [],
      })
    }

    const buildOAuthEmailAutomation = () => {
      const trigger: EmailTrigger = {
        ...automationTrigger(TRIGGER_DEFINITIONS.EMAIL),
        stepId: AutomationTriggerStepId.EMAIL,
        inputs: {
          host: "outlook.office365.com",
          port: 993,
          secure: true,
          username: "dom@example.com",
          authType: EmailTriggerAuthType.OAUTH2,
          datasourceId: "ds_1",
          authConfigId: "auth_1",
          mailbox: "INBOX",
        } satisfies EmailTriggerInputs,
      }
      return newAutomation({
        trigger,
        steps: [],
      })
    }

    const fetchStoredAutomation = async (automationId: string) => {
      return context.doInWorkspaceContext(
        config.getDevWorkspaceId(),
        async () => {
          const db = context.getWorkspaceDB()
          return db.get<Automation>(automationId)
        }
      )
    }

    it("masks the trigger password in API responses", async () => {
      const payload = buildEmailAutomation()
      const { automation: createdAutomation, message } =
        await config.api.automation.post(payload)

      expect(message).toEqual("Automation created successfully")
      const createdTrigger = ensureEmailTrigger(
        createdAutomation.definition.trigger
      )
      expect(createdTrigger.inputs.password).toMatch(/^\*+$/)

      const stored = await fetchStoredAutomation(createdAutomation._id!)
      const storedTrigger = ensureEmailTrigger(stored.definition.trigger)
      expect(storedTrigger.inputs.password).toEqual("imap-secret")

      const { automations } = await config.api.automation.fetch()
      const fetched = automations.find(
        automation => automation._id === createdAutomation._id
      )
      if (!fetched) {
        throw new Error("Expected automation to be returned from fetch()")
      }
      const fetchedTrigger = ensureEmailTrigger(fetched.definition.trigger)
      expect(fetchedTrigger.inputs.password).toMatch(/^\*+$/)
    })

    it("reuses the stored password when the placeholder is submitted", async () => {
      const payload = buildEmailAutomation("mail-secret")
      const { automation: createdAutomation } =
        await config.api.automation.post(payload)

      createdAutomation.name = "Updated Email Monitor"
      const createdTrigger = ensureEmailTrigger(
        createdAutomation.definition.trigger
      )
      createdTrigger.inputs.mailbox = "alerts"

      const { automation: updatedAutomation } =
        await config.api.automation.update(createdAutomation)

      const updatedTrigger = ensureEmailTrigger(
        updatedAutomation.definition.trigger
      )
      expect(updatedTrigger.inputs.password).toMatch(/^\*+$/)

      const stored = await fetchStoredAutomation(updatedAutomation._id!)
      const storedTrigger = ensureEmailTrigger(stored.definition.trigger)
      expect(storedTrigger.inputs.password).toEqual("mail-secret")
      expect(storedTrigger.inputs.mailbox).toEqual("alerts")
    })

    it("does not require a password for OAuth2 triggers", async () => {
      const payload = buildOAuthEmailAutomation()
      const { automation: createdAutomation, message } =
        await config.api.automation.post(payload)

      expect(message).toEqual("Automation created successfully")
      const createdTrigger = ensureEmailTrigger(
        createdAutomation.definition.trigger
      )
      expect(createdTrigger.inputs).toEqual(
        expect.objectContaining({
          authType: EmailTriggerAuthType.OAUTH2,
          datasourceId: "ds_1",
          authConfigId: "auth_1",
        })
      )
      expect(createdTrigger.inputs.password).toBeUndefined()

      const stored = await fetchStoredAutomation(createdAutomation._id!)
      const storedTrigger = ensureEmailTrigger(stored.definition.trigger)
      expect(storedTrigger.inputs.password).toBeUndefined()
    })

    it("hydrates masked passwords when testing connections", async () => {
      const payload = buildEmailAutomation("stored-secret")
      const { automation: createdAutomation } =
        await config.api.automation.post(payload)
      const trigger = ensureEmailTrigger(createdAutomation.definition.trigger)

      const response = await config.api.automation.testEmailConnection({
        ...trigger.inputs,
        automationId: createdAutomation._id,
      })

      expect(response).toEqual({ valid: true })
      expect(testEmailConnectionMock).toHaveBeenCalledWith(
        expect.objectContaining({
          host: "imap.gmail.com",
          username: "dom",
          password: "stored-secret",
        })
      )
    })

    it("refuses to hydrate the stored password when connection details change", async () => {
      const payload = buildEmailAutomation("stored-secret")
      const { automation: createdAutomation } =
        await config.api.automation.post(payload)
      const trigger = ensureEmailTrigger(createdAutomation.definition.trigger)

      const response = await config.api.automation.testEmailConnection({
        ...trigger.inputs,
        host: "attacker.example.com",
        password: "********",
        automationId: createdAutomation._id,
      })

      expect(response).toEqual({
        valid: false,
        message: "IMAP password is required when connection details change",
      })
      expect(testEmailConnectionMock).not.toHaveBeenCalled()
    })

    it("tests OAuth2 connections without a password", async () => {
      const response = await config.api.automation.testEmailConnection({
        host: "outlook.office365.com",
        port: 993,
        secure: true,
        username: "dom@example.com",
        authType: EmailTriggerAuthType.OAUTH2,
        datasourceId: "ds_1",
        authConfigId: "auth_1",
        mailbox: "INBOX",
      })

      expect(response).toEqual({ valid: true })
      const [inputs] = testEmailConnectionMock.mock.calls[0]
      expect(inputs).toEqual(
        expect.objectContaining({
          authType: EmailTriggerAuthType.OAUTH2,
          datasourceId: "ds_1",
          authConfigId: "auth_1",
        })
      )
      expect(inputs.password).toBeUndefined()
    })

    it("returns connection test failures", async () => {
      testEmailConnectionMock.mockRejectedValue(new Error("AUTH failed"))

      const response = await config.api.automation.testEmailConnection({
        host: "imap.gmail.com",
        port: 993,
        secure: true,
        username: "dom",
        password: "wrong-password",
        mailbox: "INBOX",
      })

      expect(response).toEqual({
        valid: false,
        message: "AUTH failed",
      })
    })
  })
})
