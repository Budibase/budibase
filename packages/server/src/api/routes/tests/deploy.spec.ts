import { constants, context, db as dbCore, locks } from "@budibase/backend-core"
import { structures } from "@budibase/backend-core/tests"
import {
  AgentKnowledgeSourceType,
  Automation,
  DeploymentDoc,
  DeploymentHistoryEntry,
  DeploymentStatus,
  FieldType,
  FormulaType,
  LockName,
  LockType,
  MAX_DEPLOYMENT_HISTORY,
  PublishResourceState,
  Row,
  RelationshipType,
  SharePointScopeMode,
  SharePointScopeTargetType,
  Table,
  WorkspaceApp,
  type Agent,
  type AgentSharePointKnowledgeSourceScope,
} from "@budibase/types"
import { cloneDeep } from "lodash/fp"
import { createAutomationBuilder } from "../../../automations/tests/utilities/AutomationTestBuilder"
import { getRowParams } from "../../../db/utils"
import { basicTable } from "../../../tests/utilities/structures"
import { setupDefaultCompletionsAIConfig } from "../../../tests/utilities/aiConfig"
import sdk from "../../../sdk"
import * as setup from "./utilities"

describe("/api/deploy", () => {
  let config = setup.getConfig()
  let cleanupAIConfig: undefined | (() => Promise<void>)

  afterAll(() => {
    setup.afterAll()
  })

  beforeAll(async () => {
    await config.init()
  })

  beforeEach(async () => {
    await config.newTenant()
    cleanupAIConfig = await setupDefaultCompletionsAIConfig(config, "default")
  })

  afterEach(async () => {
    await cleanupAIConfig?.()
    cleanupAIConfig = undefined
  })

  describe("GET /api/deploy/status", () => {
    it("returns empty state when unpublished", async () => {
      await config.api.workspace.unpublish(config.devWorkspaceId!)
      const res = await config.api.deploy.publishStatus()
      for (const automation of Object.values(res.automations)) {
        expect(automation.published).toBe(false)
      }
      // default screens will appear here
      for (const workspaceApp of Object.values(res.workspaceApps)) {
        expect(workspaceApp.published).toBe(false)
      }
    })

    it("returns disabled state for development-only resources", async () => {
      const table = await config.api.table.save(basicTable())

      // Create automation
      const { automation } = await createAutomationBuilder(config)
        .onRowSaved({ tableId: table._id! })
        .serverLog({ text: "Test automation" })
        .save()

      // Create workspace app
      const { workspaceApp } = await config.api.workspaceApp.create(
        structures.workspaceApps.createRequest({
          name: "Test Workspace App",
          url: "/testapp",
        })
      )

      const res = await config.api.deploy.publishStatus()

      expect(res.automations[automation._id!]).toEqual({
        published: false,
        name: automation.name,
        unpublishedChanges: true,
        state: "disabled",
      })
      expect(res.workspaceApps[workspaceApp._id!]).toEqual({
        published: false,
        name: workspaceApp.name,
        unpublishedChanges: true,
        state: "disabled",
      })
    })

    it("returns published state after full publish", async () => {
      const table = await config.api.table.save(basicTable())

      const { automation } = await createAutomationBuilder(config)
        .onRowSaved({ tableId: table._id! })
        .serverLog({ text: "Test automation" })
        .save()

      const { workspaceApp } = await config.api.workspaceApp.create(
        structures.workspaceApps.createRequest({
          name: "Test Workspace App",
          url: "/testapp",
        })
      )

      await config.api.workspace.publish(config.devWorkspace!.appId)

      const res = await config.api.deploy.publishStatus()

      expect(res.automations[automation._id!]).toEqual({
        publishedAt: expect.any(String),
        lastDeployedLiveAt: expect.any(String),
        published: true,
        name: automation.name,
        unpublishedChanges: false,
        state: "published",
      })
      expect(res.workspaceApps[workspaceApp._id!]).toEqual({
        publishedAt: expect.any(String),
        lastDeployedLiveAt: expect.any(String),
        published: true,
        name: workspaceApp.name,
        unpublishedChanges: false,
        state: "published",
      })
      expect(res.tables[table._id!]).toEqual({
        publishedAt: expect.any(String),
        lastDeployedLiveAt: expect.any(String),
        published: true,
        name: table.name,
        unpublishedChanges: false,
        state: "published",
      })
    })

    it("returns mixed state after filtered publish", async () => {
      const table = await config.api.table.save(basicTable())

      // Create two automations
      const { automation: publishedAutomation } = await createAutomationBuilder(
        config
      )
        .onRowSaved({ tableId: table._id! })
        .serverLog({ text: "Published automation" })
        .save()

      const { workspaceApp: publishedWorkspaceApp } =
        await config.api.workspaceApp.create(
          structures.workspaceApps.createRequest({
            name: "Published Workspace App",
            url: "/publishedapp",
          })
        )

      await config.api.workspace.publish(config.devWorkspace!.appId)

      const { automation: unpublishedAutomation } =
        await createAutomationBuilder(config)
          .onRowSaved({ tableId: table._id! })
          .serverLog({ text: "Unpublished automation" })
          .save()

      const { workspaceApp: unpublishedWorkspaceApp } =
        await config.api.workspaceApp.create(
          structures.workspaceApps.createRequest({
            name: "Unpublished Workspace App",
            url: "/unpublishedapp",
          })
        )

      const res = await config.api.deploy.publishStatus()

      expect(res.automations[publishedAutomation._id!]).toEqual({
        published: true,
        name: publishedAutomation.name,
        publishedAt: expect.any(String),
        lastDeployedLiveAt: expect.any(String),
        unpublishedChanges: false,
        state: "published",
      })
      expect(res.workspaceApps[publishedWorkspaceApp._id!]).toEqual({
        published: true,
        name: publishedWorkspaceApp.name,
        publishedAt: expect.any(String),
        lastDeployedLiveAt: expect.any(String),
        unpublishedChanges: false,
        state: "published",
      })

      expect(res.automations[unpublishedAutomation._id!]).toEqual({
        published: false,
        name: unpublishedAutomation.name,
        unpublishedChanges: true,
        state: "disabled",
      })
      expect(res.workspaceApps[unpublishedWorkspaceApp._id!]).toEqual({
        published: false,
        name: unpublishedWorkspaceApp.name,
        unpublishedChanges: true,
        state: "disabled",
      })
    })

    it("handles app with disabled automation/workspace app", async () => {
      const table = await config.api.table.save(basicTable())

      const { automation } = await createAutomationBuilder(config)
        .onRowSaved({ tableId: table._id! })
        .serverLog({ text: "Test automation" })
        .save({ disabled: true })

      const { workspaceApp } = await config.api.workspaceApp.create(
        structures.workspaceApps.createRequest({
          name: "Test Workspace App",
          url: "/testapp",
          disabled: true,
        })
      )

      await config.api.workspace.publish(config.devWorkspace!.appId)
      const res = await config.api.deploy.publishStatus()

      expect(res.automations[automation._id!]).toEqual({
        published: true,
        publishedAt: expect.any(String),
        name: automation.name,
        unpublishedChanges: false,
        state: "disabled",
      })
      expect(res.workspaceApps[workspaceApp._id!]).toEqual({
        published: true,
        publishedAt: expect.any(String),
        name: workspaceApp.name,
        unpublishedChanges: false,
        state: "disabled",
      })
    })

    it("does not mark never-enabled automations as deployed", async () => {
      const table = await config.api.table.save(basicTable())

      const { automation } = await createAutomationBuilder(config)
        .onRowSaved({ tableId: table._id! })
        .serverLog({ text: "Disabled automation" })
        .save({ disabled: true })

      await config.api.workspace.publish(config.devWorkspace!.appId)

      const res = await config.api.deploy.publishStatus()
      expect(res.automations[automation._id!]).toEqual({
        published: true,
        publishedAt: expect.any(String),
        name: automation.name,
        unpublishedChanges: false,
        state: "disabled",
      })
      expect(
        res.automations[automation._id!].lastDeployedLiveAt
      ).toBeUndefined()
    })

    it("returns only development resources that exist", async () => {
      const table = await config.api.table.save(basicTable())

      const { automation } = await createAutomationBuilder(config)
        .onRowSaved({ tableId: table._id! })
        .serverLog({ text: "Test automation" })
        .save()

      await config.api.workspace.publish(config.devWorkspace!.appId)

      // Delete automation from development
      await config.api.automation.delete(automation)

      const res = await config.api.deploy.publishStatus()

      // Should not include deleted automation
      expect(res.automations[automation._id!]).toBeUndefined()
      expect(Object.keys(res.automations)).toHaveLength(0)
    })

    it("does not treat live agents as published before workspace publish", async () => {
      await config.api.workspace.unpublish(config.devWorkspaceId!)

      const agent = await config.api.agent.create({
        name: "Unpublished Live Agent",
        aiconfig: "default",
        live: true,
      })

      const res = await config.api.deploy.publishStatus()

      expect(res.agents[agent._id!]).toEqual({
        published: false,
        name: agent.name,
        unpublishedChanges: true,
        state: "disabled",
      })
      expect(res.agents[agent._id!].publishedAt).toBeUndefined()
    })

    it("does not treat newly created live agents as published until next publish", async () => {
      await config.api.workspace.publish(config.devWorkspace!.appId)

      const agent = await config.api.agent.create({
        name: "Post Publish Live Agent",
        aiconfig: "default",
        live: true,
      })

      const res = await config.api.deploy.publishStatus()

      expect(res.agents[agent._id!]).toEqual({
        published: false,
        name: agent.name,
        unpublishedChanges: true,
        state: "disabled",
      })
      expect(res.agents[agent._id!].publishedAt).toBeUndefined()
    })

    it("marks published agents as having unpublished changes when public metadata changes", async () => {
      const created = await config.api.agent.create({
        name: "Metadata Agent",
        aiconfig: "default",
        live: true,
        icon: "Robot",
        iconColor: "#0B8A6A",
      })

      await config.api.workspace.publish(config.devWorkspace!.appId)

      await config.api.agent.update({
        ...created,
        name: "Metadata Agent Renamed",
        icon: "Sparkles",
        iconColor: "#B45309",
      })

      const status = await config.api.deploy.publishStatus()
      expect(status.agents[created._id!]).toEqual(
        expect.objectContaining({
          published: true,
          name: "Metadata Agent Renamed",
          unpublishedChanges: true,
          state: "published",
        })
      )

      await config.api.workspace.publish(config.devWorkspace!.appId)

      const republishedStatus = await config.api.deploy.publishStatus()
      expect(republishedStatus.agents[created._id!]).toEqual(
        expect.objectContaining({
          published: true,
          name: "Metadata Agent Renamed",
          unpublishedChanges: false,
          state: "published",
        })
      )
    })

    it("ignores SharePoint target object key order when comparing agents", async () => {
      const created = await config.api.agent.createWithOperation(
        {
          name: "SharePoint Agent",
          aiconfig: "default",
          live: true,
        },
        {
          id: "operation_1",
          name: "Main operation",
          live: false,
          enabledTools: [],
          allowKnowledgeSourceDownload: false,
        }
      )

      const setScope = async (scope: AgentSharePointKnowledgeSourceScope) => {
        await config.doInContext(config.getDevWorkspaceId(), async () => {
          const db = context.getWorkspaceDB()
          const agent = await db.get<Agent>(created._id!)
          agent.operations![0].knowledgeSources = [
            {
              id: "sharepoint_site_1",
              type: AgentKnowledgeSourceType.SHAREPOINT,
              config: {
                datasourceId: "datasource_1",
                authConfigId: "auth_1",
                site: { id: "site_1" },
                scope,
              },
            },
          ]
          await db.put(agent)
        })
      }

      await setScope({
        mode: SharePointScopeMode.SELECTED,
        targets: [
          {
            type: SharePointScopeTargetType.FOLDER,
            driveId: "drive_1",
            itemId: "item_1",
          },
        ],
      })
      await config.api.workspace.publish(config.devWorkspace!.appId)

      await setScope({
        mode: SharePointScopeMode.SELECTED,
        targets: [
          {
            itemId: "item_1",
            driveId: "drive_1",
            type: SharePointScopeTargetType.FOLDER,
          },
        ],
      })

      const status = await config.api.deploy.publishStatus()
      expect(status.agents[created._id!]).toEqual(
        expect.objectContaining({
          published: true,
          unpublishedChanges: false,
        })
      )

      await setScope({
        mode: SharePointScopeMode.SELECTED,
        targets: [
          {
            itemId: "item_2",
            driveId: "drive_1",
            type: SharePointScopeTargetType.FOLDER,
          },
        ],
      })

      const changedStatus = await config.api.deploy.publishStatus()
      expect(changedStatus.agents[created._id!].unpublishedChanges).toBe(true)
    })
  })

  describe("POST /api/deploy", () => {
    beforeAll(async () => {
      await config.init()
    })

    beforeEach(async () => {
      await config.unpublish()
    })

    function expectApp(workspace: WorkspaceApp) {
      return {
        disabled: async (
          disabled: boolean | undefined,
          state: PublishResourceState
        ) => {
          expect(
            (await config.api.workspaceApp.find(workspace._id!)).disabled
          ).toBe(disabled)

          const status = await config.api.deploy.publishStatus()
          expect(status.workspaceApps[workspace._id!]).toEqual(
            expect.objectContaining({
              state,
            })
          )
        },
      }
    }
    function expectAutomation(automation: Automation) {
      return {
        disabled: async (
          disabled: boolean | undefined,
          state: PublishResourceState
        ) => {
          expect(
            (await config.api.automation.get(automation._id!)).disabled
          ).toBe(disabled)

          const status = await config.api.deploy.publishStatus()
          expect(status.automations[automation._id!]).toEqual(
            expect.objectContaining({
              state,
            })
          )
        },
      }
    }

    async function publishProdApp() {
      await config.api.workspace.publish(config.getDevWorkspaceId())
      await config.api.workspace.sync(config.getDevWorkspaceId())
    }

    it("rejects a publish while another publish holds the lock", async () => {
      const devId = config.getDevWorkspaceId()

      let releaseLock: () => void = () => {}
      let confirmLockAcquired: () => void = () => {}
      const lockAcquired = new Promise<void>(resolve => {
        confirmLockAcquired = resolve
      })
      const heldLock = config.doInContext(devId, () =>
        locks.doWithLock(
          {
            type: LockType.AUTO_EXTEND,
            name: LockName.PUBLISH_WORKSPACE,
            resource: devId,
          },
          () =>
            new Promise<void>(resolve => {
              releaseLock = resolve
              confirmLockAcquired()
            })
        )
      )
      await lockAcquired

      await config.api.workspace.publish(devId, { status: 429 })

      releaseLock()
      await heldLock

      await config.api.workspace.publish(devId)
    })

    it("allows a publish immediately after a previous publish finished", async () => {
      await config.api.workspace.publish(config.getDevWorkspaceId())
      await config.api.workspace.publish(config.getDevWorkspaceId())
    })

    it("should define the disable value for all workspace apps when publishing for the first time", async () => {
      const { workspaceApp: publishedApp } =
        await config.api.workspaceApp.create({
          name: "Test App 1",
          url: "/app1",
          disabled: false,
        })
      const { workspaceApp: appWithoutInfo } =
        await config.api.workspaceApp.create({
          name: "Test App 2",
          url: "/app2",
        })
      const { workspaceApp: disabledApp } =
        await config.api.workspaceApp.create(
          structures.workspaceApps.createRequest({
            name: "Disabled App",
            url: "/disabled",
            disabled: true,
          })
        )

      expect(publishedApp.disabled).toBe(false)
      expect(appWithoutInfo.disabled).toBeUndefined()
      expect(disabledApp.disabled).toBe(true)

      // Publish the app for the first time
      await publishProdApp()

      await expectApp(publishedApp).disabled(
        false,
        PublishResourceState.PUBLISHED
      )
      await expectApp(appWithoutInfo).disabled(
        true,
        PublishResourceState.DISABLED
      )
      await expectApp(disabledApp).disabled(true, PublishResourceState.DISABLED)
    })

    it("should define the disable value for all automations when publishing for the first time", async () => {
      const table = await config.api.table.save(basicTable())

      const { automation: disabledAutomation } = await createAutomationBuilder(
        config
      )
        .onRowSaved({ tableId: table._id! })
        .save({ disabled: true })
      const { automation: enabledAutomation } = await createAutomationBuilder(
        config
      )
        .onRowSaved({ tableId: table._id! })
        .save({ disabled: false })
      const { automation: automationWithoutInfo } =
        await createAutomationBuilder(config)
          .onRowSaved({ tableId: table._id! })
          .save({ disabled: undefined })

      // Verify apps are not disabled before publishing
      expect(disabledAutomation.disabled).toBe(true)
      expect(enabledAutomation.disabled).toBe(false)
      expect(automationWithoutInfo.disabled).toBe(undefined)

      // Publish the app for the first time
      await publishProdApp()

      await expectAutomation(disabledAutomation).disabled(
        true,
        PublishResourceState.DISABLED
      )
      await expectAutomation(enabledAutomation).disabled(
        false,
        PublishResourceState.PUBLISHED
      )
      await expectAutomation(automationWithoutInfo).disabled(
        true,
        PublishResourceState.DISABLED
      )
    })

    it("should not disable workspace apps on subsequent publishes", async () => {
      const { workspaceApp: initialApp } = await config.api.workspaceApp.create(
        {
          name: "Test App 1",
          url: "/app1",
          disabled: undefined,
        }
      )
      await publishProdApp()

      // Remove disabled flag, simulating old apps
      const db = dbCore.getDB(config.getDevWorkspaceId())
      await db.put({
        ...(await config.api.workspaceApp.find(initialApp._id)),
        disabled: undefined,
      })

      const { workspaceApp: secondApp } = await config.api.workspaceApp.create({
        name: "Test App 2",
        url: "/app2",
        disabled: true,
      })
      await publishProdApp()

      await expectApp(initialApp).disabled(
        undefined,
        PublishResourceState.PUBLISHED
      )
      await expectApp(secondApp).disabled(true, PublishResourceState.DISABLED)
    })

    it("should not disable automations on subsequent publishes", async () => {
      const table = await config.api.table.save(basicTable())

      const { automation: initialAutomation } = await createAutomationBuilder(
        config
      )
        .onRowSaved({ tableId: table._id! })
        .save({ disabled: undefined })

      await publishProdApp()

      // Remove disabled flag, simulating old automations
      const db = dbCore.getDB(config.getDevWorkspaceId())
      await db.put({
        ...(await config.api.automation.get(initialAutomation._id!)),
        disabled: undefined,
      })

      const { automation: secondAutomation } = await createAutomationBuilder(
        config
      )
        .onRowSaved({ tableId: table._id! })
        .save({ disabled: true })
      await publishProdApp()

      await expectAutomation(initialAutomation).disabled(
        undefined,
        PublishResourceState.PUBLISHED
      )
      await expectAutomation(secondAutomation).disabled(
        true,
        PublishResourceState.DISABLED
      )
    })
  })

  it("updates production rows with new static formulas when published", async () => {
    const amountFieldName = "amount"
    const tableDefinition = basicTable(undefined, {
      schema: {
        [amountFieldName]: {
          name: amountFieldName,
          type: FieldType.NUMBER,
          constraints: {},
        },
      },
    })

    const table = await config.api.table.save(tableDefinition)

    // Initial publish so a production workspace exists
    await config.api.workspace.publish(config.devWorkspace!.appId)

    // Create a row directly in production to simulate live data
    const productionRow = await config.withHeaders(
      { [constants.Header.WORKSPACE_ID]: config.getProdWorkspaceId() },
      async () =>
        await config.api.row.save(table._id!, {
          tableId: table._id!,
          name: "Prod row",
          description: "Prod description",
          [amountFieldName]: 5,
        })
    )

    const formulaFieldName = "amountPlusOne"
    const formula = "{{ add amount 1 }}"

    const updatedTable = cloneDeep(table)
    updatedTable.schema[formulaFieldName] = {
      name: formulaFieldName,
      type: FieldType.FORMULA,
      formula,
      formulaType: FormulaType.STATIC,
      responseType: FieldType.NUMBER,
    }

    await config.api.table.save(updatedTable)

    await config.api.workspace.publish(config.devWorkspace!.appId)

    const prodRowAfterPublish = await config.withHeaders(
      { [constants.Header.WORKSPACE_ID]: config.getProdWorkspaceId() },
      async () => await config.api.row.get(table._id!, productionRow._id!)
    )

    expect(prodRowAfterPublish[formulaFieldName]).toBe(6)
  })

  it("updates static formulas on production rows spanning multiple pages", async () => {
    const amountFieldName = "amount"
    const table = await config.api.table.save(
      basicTable(undefined, {
        schema: {
          [amountFieldName]: {
            name: amountFieldName,
            type: FieldType.NUMBER,
            constraints: {},
          },
        },
      })
    )
    await config.api.workspace.publish(config.devWorkspace!.appId)

    const rowCount = 2500
    await context.doInWorkspaceContext(config.getProdWorkspaceId(), () =>
      context.getWorkspaceDB().bulkDocs(
        Array.from({ length: rowCount }, (_, amount) => ({
          _id: dbCore.generateRowID(table._id!),
          type: "row",
          tableId: table._id!,
          [amountFieldName]: amount,
        }))
      )
    )

    const formulaFieldName = "amountPlusOne"
    const updatedTable = cloneDeep(table)
    updatedTable.schema[formulaFieldName] = {
      name: formulaFieldName,
      type: FieldType.FORMULA,
      formula: "{{ add amount 1 }}",
      formulaType: FormulaType.STATIC,
      responseType: FieldType.NUMBER,
    }
    await config.api.table.save(updatedTable)

    await config.api.workspace.publish(config.devWorkspace!.appId)

    const prodRows = await context.doInWorkspaceContext(
      config.getProdWorkspaceId(),
      async () =>
        (
          await context
            .getWorkspaceDB()
            .allDocs<Row>(
              getRowParams(table._id!, null, { include_docs: true })
            )
        ).rows.map(row => row.doc!)
    )
    expect(prodRows).toHaveLength(rowCount)
    expect(
      prodRows.filter(row => row[formulaFieldName] !== row[amountFieldName] + 1)
    ).toEqual([])
  })

  it("migrates production row data when a column is renamed in development", async () => {
    const table = await config.api.table.save(basicTable())
    await config.api.row.save(table._id!, {
      name: "Test Row",
      description: "original value",
    })

    await config.api.workspace.publish(config.devWorkspace!.appId)

    const renamedSchema = {
      ...table.schema,
      details: {
        ...table.schema.description,
        name: "details",
      },
    }

    // casting to any here because TS can't infer the description property properly.
    delete (renamedSchema as any).description

    const renamedTable = await config.api.table.save({
      ...table,
      schema: renamedSchema,
      _rename: { old: "description", updated: "details" },
    })

    const devRows = await config.api.row.search(renamedTable._id!, {
      query: {},
    })
    expect(devRows.rows[0].details).toBe("original value")

    await config.api.workspace.publish(config.devWorkspace!.appId)

    await config.withProdApp(async () => {
      const prodRows = await config.api.row.search(renamedTable._id!, {
        query: {},
      })

      expect(prodRows.rows[0].details).toBe("original value")
      expect(prodRows.rows[0].description).toBeUndefined()
    })
  })

  it("applies pending renames even when the replicated schema is stale", async () => {
    const table = await config.api.table.save(basicTable())
    await config.api.row.save(table._id!, {
      name: "Test Row",
      description: "original value",
    })

    await config.api.workspace.publish(config.devWorkspace!.appId)

    const rename = { old: "description", updated: "details" }
    const renamedSchema = {
      ...table.schema,
      details: {
        ...table.schema.description,
        name: "details",
      },
    }
    delete (renamedSchema as any).description

    const renamedTable = await config.api.table.save({
      ...table,
      schema: renamedSchema,
      _rename: rename,
    })

    // Simulating that we got a stale schema that still uses the old column.
    await config.doInContext(config.getDevWorkspaceId(), async () => {
      const db = context.getWorkspaceDB()
      const tableDoc = await db.tryGet<Table>(renamedTable._id!)
      if (tableDoc) {
        tableDoc.schema = {
          ...tableDoc.schema,
          description: { ...table.schema.description, name: "description" },
        }
        delete tableDoc.schema.details
        await db.put(tableDoc)
      }

      const rows = (
        await db.allDocs<Row>(
          getRowParams(renamedTable._id!, null, { include_docs: true })
        )
      ).rows.map(row => row.doc!)

      await db.bulkDocs(
        rows.map(row => {
          const updated: Row = {
            ...row,
            description: row.details || row.description,
          }
          delete updated.details
          return updated
        })
      )
    })

    await config.api.workspace.publish(config.devWorkspace!.appId)

    await config.withProdApp(async () => {
      const prodRows = await config.api.row.search(renamedTable._id!, {
        query: {},
      })

      expect(prodRows.rows[0].details).toBe("original value")
      expect(prodRows.rows[0].description).toBeUndefined()

      const prodTable = await config.api.table.get(renamedTable._id!)
      expect(prodTable.pendingColumnRenames || []).toHaveLength(0)
      expect(prodTable.schema.details).toBeDefined()
    })
  })

  it("keeps dev revisions aligned with prod after column renames to avoid rev gaps", async () => {
    const table = await config.api.table.save(basicTable())
    await config.api.workspace.publish(config.devWorkspace!.appId)

    const renamedSchema = {
      ...table.schema,
      details: {
        ...table.schema.description,
        name: "details",
      },
    }
    delete (renamedSchema as any).description

    const renamedTable = await config.api.table.save({
      ...table,
      schema: renamedSchema,
      _rename: { old: "description", updated: "details" },
    })

    // First publish after rename
    await config.api.workspace.publish(config.devWorkspace!.appId)
    // Second publish should not see prod ahead of dev
    await config.api.workspace.publish(config.devWorkspace!.appId)

    let prodRevNum: number | undefined
    await config.withProdApp(async () => {
      const prodTable = await config.api.table.get(renamedTable._id!)
      expect(prodTable._deleted).toBeFalsy()
      prodRevNum = parseInt(prodTable._rev!.split("-")[0])
    })

    await config.doInContext(config.getDevWorkspaceId(), async () => {
      const db = context.getWorkspaceDB()
      const devTable = await db.get<Table>(renamedTable._id!)
      const devRevNum = parseInt(devTable._rev!.split("-")[0])
      expect(devRevNum).toBeGreaterThanOrEqual(prodRevNum!)
    })
  })

  it("keeps dev revisions aligned when multiple pending renames would bump prod multiple times", async () => {
    const table = await config.api.table.save(basicTable())
    await config.api.workspace.publish(config.devWorkspace!.appId)

    // First rename
    const renamedOnce = await config.api.table.save({
      ...table,
      schema: {
        ...table.schema,
        details: { ...table.schema.description, name: "details" },
      },
      _rename: { old: "description", updated: "details" },
    })

    // Second rename on the already renamed table
    const renamedTwice = await config.api.table.save({
      ...renamedOnce,
      schema: {
        ...renamedOnce.schema,
        fullName: { ...renamedOnce.schema.name, name: "fullName" },
      },
      _rename: { old: "name", updated: "fullName" },
    })

    await config.api.workspace.publish(config.devWorkspace!.appId)
    await config.api.workspace.publish(config.devWorkspace!.appId)

    let prodRevNum: number | undefined
    await config.withProdApp(async () => {
      const prodTable = await config.api.table.get(renamedTwice._id!)
      expect(prodTable._deleted).toBeFalsy()
      prodRevNum = parseInt(prodTable._rev!.split("-")[0])
    })

    await config.doInContext(config.getDevWorkspaceId(), async () => {
      const db = context.getWorkspaceDB()
      const devTable = await db.get<Table>(renamedTwice._id!)
      const devRevNum = parseInt(devTable._rev!.split("-")[0])
      expect(devRevNum).toBeGreaterThanOrEqual(prodRevNum!)
    })
  })

  it("applies pending renames when related tables are rewritten during the rename loop", async () => {
    const created: Table[] = []
    for (let i = 0; i < 3; i++) {
      created.push(
        await config.api.table.save(
          basicTable(undefined, { name: `Table${i}` })
        )
      )
    }
    const [target, ...writers] = created.sort((a, b) =>
      a._id!.localeCompare(b._id!)
    )

    for (const [index, writer] of writers.entries()) {
      const latest = await config.api.table.get(writer._id!)
      await config.api.table.save({
        ...latest,
        schema: {
          ...latest.schema,
          [`rel${index}`]: {
            type: FieldType.LINK,
            name: `rel${index}`,
            fieldName: `back${index}`,
            tableId: target._id!,
            relationshipType: RelationshipType.MANY_TO_MANY,
          },
        },
      })
    }

    await config.api.workspace.publish(config.devWorkspace!.appId)

    for (const table of [target, ...writers]) {
      const latest = await config.api.table.get(table._id!)
      const schema = {
        ...latest.schema,
        details: { ...latest.schema.description, name: "details" },
      }
      delete (schema as any).description
      await config.api.table.save({
        ...latest,
        schema,
        _rename: { old: "description", updated: "details" },
      })
    }

    await config.api.workspace.publish(config.devWorkspace!.appId)

    await config.withProdApp(async () => {
      for (const table of [target, ...writers]) {
        const prodTable = await config.api.table.get(table._id!)
        expect(prodTable.schema.details).toBeDefined()
        expect(prodTable.schema.description).toBeUndefined()
        expect(prodTable.pendingColumnRenames || []).toHaveLength(0)
      }
    })
  })

  describe("deployment history", () => {
    const getDeploymentDoc = async () =>
      await config.doInContext(config.getDevWorkspaceId(), async () => {
        const db = context.getWorkspaceDB()
        return await db.tryGet<DeploymentDoc>("deployments")
      })

    const writeHistory = async (
      history: Record<string, DeploymentHistoryEntry>
    ) =>
      await config.doInContext(config.getDevWorkspaceId(), async () => {
        const db = context.getWorkspaceDB()
        const existing = await db.tryGet<DeploymentDoc>("deployments")
        await db.put({ ...existing, _id: "deployments", history })
      })

    const seedHistory = async (count: number) => {
      const history: Record<string, DeploymentHistoryEntry> = {}
      for (let i = 0; i < count; i++) {
        const _id = `seeded-${i.toString().padStart(4, "0")}`
        history[_id] = {
          _id,
          appId: config.getDevWorkspaceId(),
          status: DeploymentStatus.SUCCESS,
          // oldest first, all in the past so a real publish always wins
          updatedAt: 1000 + i,
        }
      }
      await writeHistory(history)
    }

    it("bounds the stored history when publishing", async () => {
      await seedHistory(MAX_DEPLOYMENT_HISTORY + 25)

      await config.api.workspace.publish(config.getDevWorkspaceId())

      const doc = await getDeploymentDoc()
      const history = Object.values(doc!.history!)
      expect(history.length).toBe(MAX_DEPLOYMENT_HISTORY)

      const successful = history.filter(
        entry => !entry._id.startsWith("seeded-") && entry.status === "SUCCESS"
      )
      expect(successful.length).toBe(1)
      expect(history.some(entry => entry._id === "seeded-0000")).toBe(false)
      expect(
        history.some(
          entry => entry._id === `seeded-${String(MAX_DEPLOYMENT_HISTORY + 24)}`
        )
      ).toBe(false)
    })

    it("keeps the deployment being written when stored entries are newer", async () => {
      // a clock-skewed peer can leave entries dated ahead of this node's now
      const future = Date.now() + 60 * 60 * 1000
      const history: Record<string, DeploymentHistoryEntry> = {}
      for (let i = 0; i < MAX_DEPLOYMENT_HISTORY + 10; i++) {
        const _id = `future-${i.toString().padStart(4, "0")}`
        history[_id] = {
          _id,
          appId: config.getDevWorkspaceId(),
          status: DeploymentStatus.SUCCESS,
          updatedAt: future + i,
        }
      }
      await writeHistory(history)

      await config.api.workspace.publish(config.getDevWorkspaceId())

      const doc = await getDeploymentDoc()
      const entries = Object.values(doc!.history!)
      expect(entries.length).toBe(MAX_DEPLOYMENT_HISTORY)
      const written = entries.filter(entry => !entry._id.startsWith("future-"))
      expect(written).toHaveLength(1)
      expect(written[0].status).toBe(DeploymentStatus.SUCCESS)
    })

    it("truncates long error messages", async () => {
      const message = "x".repeat(5000)
      jest
        .spyOn(sdk.workspaces, "isWorkspacePublished")
        .mockRejectedValueOnce(new Error(message))

      await config.api.workspace.publish(config.getDevWorkspaceId(), {
        status: 500,
      })

      const doc = await getDeploymentDoc()
      const failure = Object.values(doc!.history!).find(
        entry => entry.status === DeploymentStatus.FAILURE
      )
      expect(failure!.err!.length).toBe(1000)
    })

    describe("GET /api/deployments", () => {
      it("returns an empty array when there is no history", async () => {
        await writeHistory({})
        const res = await config.api.deploy.fetchDeployments()
        expect(res).toEqual([])
      })

      it("returns deployments newest first", async () => {
        await seedHistory(30)

        const deployments = await config.api.deploy.fetchDeployments()
        expect(deployments).toHaveLength(30)
        expect(deployments[0]._id).toBe("seeded-0029")
        expect(deployments[29]._id).toBe("seeded-0000")
      })

      it("marks stuck pending deployments as failed", async () => {
        await writeHistory({
          stuck: {
            _id: "stuck",
            appId: config.getDevWorkspaceId(),
            status: DeploymentStatus.PENDING,
            updatedAt: Date.now() - 60 * 60 * 1000,
            fileUploadProgress: { completed: 2, total: 4 },
          },
        })

        const res = await config.api.deploy.fetchDeployments()
        expect(res[0]).toEqual(
          expect.objectContaining({
            _id: "stuck",
            status: DeploymentStatus.FAILURE,
            err: "Timed out",
          })
        )
        expect(res[0].fileUploadProgress).toBeUndefined()
      })
    })
  })
})
