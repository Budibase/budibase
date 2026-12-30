import { context } from "@budibase/backend-core"
import { structures } from "@budibase/backend-core/tests"
import { helpers } from "@budibase/shared-core"
import {
  FieldType,
  RelationshipType,
  ToolExecutionPrincipal,
  type Row,
  type Screen,
} from "@budibase/types"
import { DatabaseImpl } from "../../../../../backend-core/src/db/couch/DatabaseImpl"
import { createAutomationBuilder } from "../../../automations/tests/utilities/AutomationTestBuilder"
import { getRowParams } from "../../../db/utils"
import sdk from "../../../sdk"
import { withPublishLock } from "../../controllers/deploy"
import { getQueryToolBindingsForResource } from "../../../sdk/workspace/ai/agents/queryToolReferences"
import TestConfiguration from "../../../tests/utilities/TestConfiguration"
import { setupDefaultCompletionsAIConfig } from "../../../tests/utilities/aiConfig"
import {
  basicDatasource,
  basicQuery,
  basicTable,
} from "../../../tests/utilities/structures"

describe("explicit project membership", () => {
  const config = new TestConfiguration()
  let cleanupAIConfig: undefined | (() => Promise<void>)
  beforeEach(async () => {
    await config.newTenant()
    cleanupAIConfig = await setupDefaultCompletionsAIConfig(config, "default")
  })
  afterEach(async () => {
    await cleanupAIConfig?.()
    cleanupAIConfig = undefined
  })
  afterAll(() => config.end())

  const createAutomationButtonScreen = ({
    workspaceAppId,
    automationId,
  }: {
    workspaceAppId: string
    automationId: string
  }): Screen => ({
    props: {
      _id: "automation-button-root",
      _component: "@budibase/standard-components/container",
      _styles: { normal: {}, hover: {}, active: {}, selected: {} },
      _instanceName: "Root",
      _children: [
        {
          _id: "automation-button",
          _component: "@budibase/standard-components/button",
          _styles: { normal: {}, hover: {}, active: {}, selected: {} },
          _instanceName: "Trigger automation button",
          _children: [],
          onClick: [
            {
              "##eventHandlerType": "Trigger Automation",
              parameters: { automationId },
            },
          ],
        },
      ],
    },
    routing: {
      route: "/automation-button",
      roleId: "BASIC",
      homeScreen: false,
    },
    name: "automation-button-screen",
    workspaceAppId,
  })

  const assignResourceWithoutDependencies = async ({
    resourceId,
    projectIds,
  }: {
    resourceId: string
    projectIds: string[]
  }) => {
    const resourceRev = await config.doInContext(
      config.getDevWorkspaceId(),
      async () => (await context.getWorkspaceDB().get(resourceId))._rev!
    )
    await config.api.project.updateAssignment(resourceId, {
      resourceRev,
      projectIds,
    })
  }

  const createTableWithLinkedSibling = async ({ name }: { name: string }) => {
    const sibling = await config.api.table.save(
      basicTable(undefined, { name: `${name} sibling` })
    )
    const definition = basicTable(undefined, { name })
    const table = await config.api.table.save({
      ...definition,
      schema: {
        ...definition.schema,
        sibling: {
          type: FieldType.LINK,
          name: `${name} sibling`,
          fieldName: name.toLowerCase(),
          relationshipType: RelationshipType.MANY_TO_MANY,
          tableId: sibling._id!,
        },
      },
    })
    return { table, sibling }
  }

  const createQueryMoveFixture = async () => {
    const { project: sharedProject } = await config.api.project.create({
      name: "Shared project",
    })
    const { project: destinationProject } = await config.api.project.create({
      name: "Destination project",
    })
    const { project: agentProject } = await config.api.project.create({
      name: "Agent project",
    })
    const { project: excludedAgentProject } = await config.api.project.create({
      name: "Excluded agent project",
    })
    const excludedTable = await config.api.table.save(
      basicTable(undefined, { name: "Excluded reference" })
    )
    const addedTable = await config.api.table.save(
      basicTable(undefined, { name: "Added reference" })
    )
    const sourceDatasource = await config.api.datasource.create({
      ...basicDatasource().datasource,
      name: "Source datasource",
    })
    const destinationDatasource = await config.api.datasource.create({
      ...basicDatasource().datasource,
      name: "Destination datasource",
    })
    await assignResourceWithoutDependencies({
      resourceId: destinationDatasource._id!,
      projectIds: [sharedProject._id, destinationProject._id],
    })
    const query = await config.api.query.save({
      ...basicQuery(sourceDatasource._id!),
      parameters: [
        { name: "existing", default: `{{ ${excludedTable._id}.name }}` },
      ],
    })
    await assignResourceWithoutDependencies({
      resourceId: sourceDatasource._id!,
      projectIds: [sharedProject._id, agentProject._id],
    })
    const existingBindings = getQueryToolBindingsForResource({
      datasource: sourceDatasource,
      query,
    })
    const agent = await config.api.agent.createWithOperation(
      {
        name: "Query agent",
      },
      {
        id: "operation_1",
        name: "Run query",
        live: false,
        promptInstructions: `Use {{ ${existingBindings.readableBinding} }}.`,
        enabledTools: [
          {
            toolName: existingBindings.runtimeBinding,
            executionPrincipal: ToolExecutionPrincipal.ADMIN,
          },
        ],
        allowKnowledgeSourceDownload: true,
      }
    )
    await assignResourceWithoutDependencies({
      resourceId: agent._id!,
      projectIds: [
        sharedProject._id,
        agentProject._id,
        excludedAgentProject._id,
      ],
    })
    return {
      sharedProject,
      destinationProject,
      agentProject,
      excludedTable,
      addedTable,
      destinationDatasource,
      query,
      agent,
    }
  }

  describe("resource saves", () => {
    it("allows other saves during schema discovery and revalidates projects afterwards", async () => {
      const { project } = await config.api.project.create({
        name: "Operations",
      })
      const { workspaceApp } = await config.api.workspaceApp.create({
        name: "Unrelated app",
        url: "/unrelated-app",
      })
      let schemaStarted!: () => void
      let releaseSchema!: () => void
      const schemaReady = new Promise<void>(
        resolve => (schemaStarted = resolve)
      )
      const schemaPending = new Promise<void>(
        resolve => (releaseSchema = resolve)
      )
      const buildSchema = jest
        .spyOn(sdk.datasources, "buildFilteredSchema")
        .mockImplementationOnce(async () => {
          schemaStarted()
          await schemaPending
          return { tables: {}, errors: {} }
        })

      const datasourceSave = config
        .request!.post("/api/datasources")
        .set(config.defaultHeaders())
        .send({
          datasource: {
            ...basicDatasource().datasource,
            name: "Slow schema",
            projectIds: [project._id],
          },
          fetchSchema: true,
        })
        .expect(404)
        .then(() => undefined)

      try {
        await helpers.withTimeout(5000, () => schemaReady)
        await helpers.withTimeout(5000, async () => {
          const { isDefault: _isDefault, ...update } = workspaceApp
          await config.api.workspaceApp.update({
            ...update,
            name: "Saved during schema discovery",
          })
          await config.api.project.delete(project._id, project._rev)
        })
      } finally {
        releaseSchema()
        await datasourceSave.finally(() => buildSchema.mockRestore())
      }

      expect((await config.api.workspaceApp.find(workspaceApp._id!)).name).toBe(
        "Saved during schema discovery"
      )
      expect(
        (await config.api.datasource.fetch()).map(datasource => datasource.name)
      ).not.toContain("Slow schema")
    })

    it("allows another save during screen plugin processing after persistence", async () => {
      const { project } = await config.api.project.create({
        name: "Operations",
      })
      const { workspaceApp } = await config.api.workspaceApp.create({
        name: "Ops app",
        url: "/ops-app",
        projectIds: [project._id],
      })
      const automation = await config.createAutomation()
      const plugins = jest.replaceProperty(sdk, "plugins", {
        ...sdk.plugins,
        addUsedPluginsForScreen: async () => {
          await helpers.withTimeout(5000, () =>
            config.api.workspaceApp.create({
              name: "Other app",
              url: "/other-app",
            })
          )
          return false
        },
      })
      try {
        await config.api.screen.save(
          createAutomationButtonScreen({
            workspaceAppId: workspaceApp._id!,
            automationId: automation._id!,
          })
        )
      } finally {
        plugins.restore()
      }
      expect(
        (await config.api.automation.get(automation._id!)).projectIds
      ).toBeUndefined()
      expect(
        (await config.api.workspaceApp.fetch()).workspaceApps.map(
          app => app.name
        )
      ).toContain("Other app")
    })

    it.each([
      { request: "omitted", status: 200 },
      { request: "changed", status: 409 },
      { request: "cleared", status: 409 },
    ])(
      "preserves a concurrent assignment with $request project IDs on table save",
      async ({ request, status }) => {
        const { project } = await config.api.project.create({
          name: "Operations",
        })
        const { project: other } = await config.api.project.create({
          name: "Support",
        })
        const requestedIds: Record<string, string[] | undefined> = {
          changed: [project._id],
          cleared: [],
        }
        const table = await config.api.table.save(basicTable())
        const getTable = sdk.tables.getTable
        const read = jest
          .spyOn(sdk.tables, "getTable")
          .mockImplementationOnce(async id => {
            const previous = await getTable(id)
            await assignResourceWithoutDependencies({
              resourceId: table._id!,
              projectIds: [other._id],
            })
            return previous
          })
        try {
          await config.api.table.save(
            { ...table, projectIds: requestedIds[request] },
            { status }
          )
        } finally {
          read.mockRestore()
        }
        expect((await config.api.table.get(table._id!)).projectIds).toEqual([
          other._id,
        ])
      }
    )

    it.each([
      { change: "rename", rename: { old: "description", updated: "notes" } },
      { change: "deletion", rename: undefined },
    ])(
      "leaves row values intact when an assignment conflicts with a column $change",
      async ({ rename }) => {
        const { project } = await config.api.project.create({
          name: "Operations",
        })
        const table = await config.api.table.save(basicTable())
        const row = await config.api.row.save(table._id!, {
          name: "Customer",
          description: "Keep me",
        })
        const { description, ...schema } = table.schema
        const allDocs = DatabaseImpl.prototype.allDocs
        const read = jest
          .spyOn(DatabaseImpl.prototype, "allDocs")
          .mockImplementation(async function (this: DatabaseImpl, params) {
            const result = await allDocs.call(this, params)
            if (params.startkey === getRowParams(table._id).startkey) {
              read.mockRestore()
              await assignResourceWithoutDependencies({
                resourceId: table._id!,
                projectIds: [project._id],
              })
            }
            return result
          })
        try {
          await config.api.table.save(
            {
              ...table,
              _rename: rename,
              schema: rename
                ? { ...schema, notes: { ...description, name: "notes" } }
                : schema,
            },
            { status: 409 }
          )
        } finally {
          read.mockRestore()
        }

        const saved = await config.api.table.get(table._id!)
        expect(saved.projectIds).toEqual([project._id])
        expect(saved.schema.description).toBeDefined()
        expect(await config.api.row.get(table._id!, row._id!)).toMatchObject({
          _rev: row._rev,
          description: "Keep me",
        })
      }
    )

    it("rejects a stale table rename that would restore a removed assignment", async () => {
      const { project } = await config.api.project.create({
        name: "Operations",
      })
      const table = await config.api.table.save({
        ...basicTable(),
        projectIds: [project._id],
      })
      await config.api.project.updateAssignment(table._id!, {
        resourceRev: table._rev!,
        projectIds: [],
      })
      await config.api.table.save(
        { ...table, name: "Renamed" },
        { status: 409 }
      )
      const current = await config.api.table.get(table._id!)
      expect(current.projectIds).toBeUndefined()
      expect(current.name).toBe(table.name)
    })

    it("allows a table revision refresh when membership is unchanged", async () => {
      const { project } = await config.api.project.create({
        name: "Operations",
      })
      const table = await config.api.table.save({
        ...basicTable(),
        projectIds: [project._id],
      })
      await config.api.project.updateAssignment(table._id!, {
        resourceRev: table._rev!,
        projectIds: [project._id],
      })
      const saved = await config.api.table.save({ ...table, name: "Renamed" })
      expect(saved.name).toBe("Renamed")
      expect(saved.projectIds).toEqual([project._id])
    })

    it("cannot restore a deleted project from a stale agent update", async () => {
      const { project } = await config.api.project.create({
        name: "Operations",
      })
      const agent = await config.api.agent.create({
        name: "Ops agent",
        aiconfig: "default",
        projectIds: [project._id],
      })
      await config.api.project.delete(project._id, project._rev)

      await config.api.agent.update(
        { ...agent, name: "Stale edit", projectIds: undefined },
        { status: 409 }
      )

      const { agents } = await config.api.agent.fetch()
      const saved = agents.find(candidate => candidate._id === agent._id)
      expect(saved?.name).toEqual("Ops agent")
      expect(saved?.projectIds).toBeUndefined()
    })

    it("resolves cyclic links on demand without assigning the other table", async () => {
      const { project } = await config.api.project.create({
        name: "Operations",
      })
      const { table, sibling } = await createTableWithLinkedSibling({
        name: "Orders",
      })
      await assignResourceWithoutDependencies({
        resourceId: table._id!,
        projectIds: [project._id],
      })
      const { dependencies } = await config.api.project.dependencies(
        project._id
      )
      expect(dependencies.map(resource => resource.id)).toEqual([sibling._id])
      expect(
        (await config.api.table.get(sibling._id!)).projectIds
      ).toBeUndefined()
    })

    it("does not build a workspace graph for a project member save", async () => {
      const { project } = await config.api.project.create({
        name: "Operations",
      })
      const { workspaceApp } = await config.api.workspaceApp.create(
        structures.workspaceApps.createRequest({
          name: "Assigned app",
          projectIds: [project._id],
          url: "/unassigned-app",
        })
      )
      const analyseDependencies = jest.fn(
        sdk.resources.analyseResourceDependencies
      )
      const resources = jest.replaceProperty(sdk, "resources", {
        ...sdk.resources,
        analyseResourceDependencies: analyseDependencies,
      })

      try {
        await config.api.workspaceApp.update({
          _id: workspaceApp._id,
          _rev: workspaceApp._rev,
          name: "Renamed",
          url: workspaceApp.url,
          navigation: workspaceApp.navigation,
          theme: workspaceApp.theme,
          customTheme: workspaceApp.customTheme,
          disabled: workspaceApp.disabled,
        })
        expect(analyseDependencies).not.toHaveBeenCalled()
      } finally {
        resources.restore()
      }
    })

    it.each(["create", "update"])(
      "allows project assignment during a table row import (%s)",
      async operation => {
        const { project } = await config.api.project.create({
          name: "During import",
        })
        const definition = basicTable(undefined, { name: "Import target" })
        definition.schema.status = {
          name: "status",
          type: FieldType.OPTIONS,
          constraints: { inclusion: ["old"] },
        }
        const table =
          operation === "create"
            ? definition
            : await config.api.table.save(definition)
        let importStarted!: (tableId: string) => void
        let releaseImport!: () => void
        const ready = new Promise<string>(resolve => (importStarted = resolve))
        const pending = new Promise<void>(resolve => (releaseImport = resolve))
        const originalBulkDocs = DatabaseImpl.prototype.bulkDocs
        let paused = false
        const bulkDocs = jest
          .spyOn(DatabaseImpl.prototype, "bulkDocs")
          .mockImplementation(async function (this: DatabaseImpl, docs) {
            const row = docs.find(
              doc => doc.type === "row" && doc.name === "Imported row"
            )
            if (row && !paused) {
              paused = true
              importStarted(row.tableId)
              await pending
            }
            return originalBulkDocs.call(this, docs)
          })
        const saving = config.api.table.save({
          ...table,
          rows: [{ name: "Imported row", status: "new" }],
        })
        try {
          const tableId = await helpers.withTimeout(5000, () => ready)
          await helpers.withTimeout(5000, () =>
            assignResourceWithoutDependencies({
              resourceId: tableId,
              projectIds: [project._id],
            })
          )
        } finally {
          releaseImport()
          await saving.finally(() => bulkDocs.mockRestore())
        }
        const saved = await saving
        const persisted = await config.api.table.get(saved._id!)
        expect(persisted.projectIds).toEqual([project._id])
        expect(persisted.schema.status.constraints?.inclusion).toEqual([
          "new",
          "old",
        ])
        expect(await config.api.row.fetch(saved._id!)).toEqual([
          expect.objectContaining({ name: "Imported row", status: "new" }),
        ])
      }
    )

    it.each([
      { change: "delete", concurrentRowEdit: false },
      { change: "rename", concurrentRowEdit: false },
      { change: "rename", concurrentRowEdit: true },
    ])(
      "reconciles imported rows after a concurrent $change (row edit: $concurrentRowEdit)",
      async ({ change, concurrentRowEdit }) => {
        const definition = basicTable()
        definition.schema.description = {
          name: "description",
          type: FieldType.OPTIONS,
          constraints: { inclusion: ["old"] },
        }
        const table = await config.api.table.save(definition)
        let importStarted!: () => void
        let releaseImport!: () => void
        const ready = new Promise<void>(resolve => (importStarted = resolve))
        const pending = new Promise<void>(resolve => (releaseImport = resolve))
        const originalBulkDocs = DatabaseImpl.prototype.bulkDocs
        let paused = false
        let conflicted = false
        let importedRowId: string | undefined
        const bulkDocs = jest
          .spyOn(DatabaseImpl.prototype, "bulkDocs")
          .mockImplementation(async function (this: DatabaseImpl, docs) {
            const row = docs.find(
              doc => doc.type === "row" && doc.name === "Imported row"
            )
            if (row && !paused) {
              paused = true
              importedRowId = row._id
              importStarted()
              await pending
            }
            if (
              row &&
              row.description === undefined &&
              concurrentRowEdit &&
              !conflicted
            ) {
              conflicted = true
              const persisted = await this.get<Row>(row._id!)
              await this.put({
                ...persisted,
                name: "Edited during reconciliation",
              })
            }
            return originalBulkDocs.call(this, docs)
          })
        const saving = config.api.table.save({
          ...table,
          rows: [{ name: "Imported row", description: "Keep on rename" }],
        })
        try {
          await helpers.withTimeout(5000, () => ready)
          await helpers.withTimeout(5000, async () => {
            const current = await config.api.table.get(table._id!)
            const { description, ...schema } = current.schema
            await config.api.table.save({
              ...current,
              ...(change === "rename"
                ? { _rename: { old: "description", updated: "notes" } }
                : {}),
              schema: {
                ...schema,
                ...(change === "rename"
                  ? { notes: { ...description, name: "notes" } }
                  : {}),
              },
            })
          })
        } finally {
          releaseImport()
          await saving.finally(() => bulkDocs.mockRestore())
        }

        const saved = await saving
        expect(conflicted).toBe(concurrentRowEdit)
        expect(saved.schema.description).toBeUndefined()
        if (change === "rename") {
          expect(saved.schema.notes.constraints?.inclusion).toEqual([
            "Keep on rename",
            "old",
          ])
        }
        await config.doInContext(config.getDevWorkspaceId(), async () => {
          // Read the document directly: row responses can hide obsolete fields.
          const persisted = await context
            .getWorkspaceDB()
            .get<Row>(importedRowId!)
          expect(persisted.name).toBe(
            concurrentRowEdit ? "Edited during reconciliation" : "Imported row"
          )
          expect(persisted.description).toBeUndefined()
          expect(persisted.notes).toBe(
            change === "rename" ? "Keep on rename" : undefined
          )
        })
      }
    )

    it("rejects an import before changing its table while publishing holds the lock", async () => {
      const table = await config.api.table.save(basicTable())
      await config.doInContext(config.getDevWorkspaceId(), () =>
        withPublishLock(async () => {
          await config.api.table.save(
            {
              ...table,
              name: "Should not save",
              rows: [{ name: "New row" }],
            },
            { status: 429 }
          )
          const emptyTable = await config.api.table.save({
            ...basicTable(),
            rows: [],
          })
          expect(emptyTable._id).toBeDefined()
        })
      )
      expect((await config.api.table.get(table._id!)).name).toBe(table.name)
      expect(await config.api.row.fetch(table._id!)).toEqual([])
    })

    it("preserves an imported value when publishing would clear a concurrent rename", async () => {
      const definition = basicTable()
      definition.schema.description = {
        name: "description",
        type: FieldType.OPTIONS,
        constraints: { inclusion: ["old"] },
      }
      const original = await config.api.table.save(definition)
      const { description, ...schema } = original.schema
      const table = await config.api.table.save({
        ...original,
        _rename: { old: "description", updated: "notes" },
        schema: { ...schema, notes: { ...description, name: "notes" } },
      })
      expect(table.pendingColumnRenames).toHaveLength(1)

      let importStarted!: () => void
      let releaseImport!: () => void
      const ready = new Promise<void>(resolve => (importStarted = resolve))
      const pending = new Promise<void>(resolve => (releaseImport = resolve))
      const originalBulkDocs = DatabaseImpl.prototype.bulkDocs
      let importedRowId: string | undefined
      let paused = false
      const bulkDocs = jest
        .spyOn(DatabaseImpl.prototype, "bulkDocs")
        .mockImplementation(async function (this: DatabaseImpl, docs) {
          const row = docs.find(
            doc => doc.type === "row" && doc.name === "Imported row"
          )
          if (row && !paused) {
            paused = true
            importedRowId = row._id
            importStarted()
            await pending
          }
          return originalBulkDocs.call(this, docs)
        })
      const saving = config.api.table.save({
        ...table,
        rows: [{ name: "Imported row", notes: "Keep on rename" }],
      })
      try {
        await helpers.withTimeout(5000, () => ready)
        const current = await config.api.table.get(table._id!)
        const { notes, ...currentSchema } = current.schema
        await config.api.table.save({
          ...current,
          _rename: { old: "notes", updated: "summary" },
          schema: {
            ...currentSchema,
            summary: { ...notes, name: "summary" },
          },
        })
        await config.api.workspace.publish(config.getDevWorkspaceId(), {
          status: 429,
        })
        const unpublished = await config.api.table.get(table._id!)
        expect(unpublished.pendingColumnRenames).toHaveLength(2)
      } finally {
        releaseImport()
        await saving.finally(() => bulkDocs.mockRestore())
      }

      const saved = await saving
      expect(saved.schema.summary.constraints?.inclusion).toEqual([
        "Keep on rename",
        "old",
      ])
      await config.doInContext(config.getDevWorkspaceId(), async () => {
        const persisted = await context
          .getWorkspaceDB()
          .get<Row>(importedRowId!)
        expect(persisted.summary).toBe("Keep on rename")
        expect(persisted.notes).toBeUndefined()
        expect(persisted.description).toBeUndefined()
      })
      await config.api.workspace.publish(config.getDevWorkspaceId())
      expect(
        (await config.api.table.get(table._id!)).pendingColumnRenames
      ).toEqual([])
    })

    it("rejects malformed datasource entities before schema discovery", async () => {
      const prepare = jest
        .spyOn(sdk.datasources, "prepareForSave")
        .mockRejectedValueOnce(new Error("Schema discovery should not run"))
      try {
        await config
          .request!.post("/api/datasources")
          .set(config.defaultHeaders())
          .send({
            datasource: {
              ...basicDatasource().datasource,
              entities: { invalid: null },
            },
            fetchSchema: true,
          })
          .expect(400)
        expect(prepare).not.toHaveBeenCalled()
      } finally {
        prepare.mockRestore()
      }
    })

    it("exports a selected table even when its referencing automation is excluded", async () => {
      const { project } = await config.api.project.create({
        name: "Operations",
      })
      const { workspaceApp } = await config.api.workspaceApp.create(
        structures.workspaceApps.createRequest({ projectIds: [project._id] })
      )
      const table = await config.api.table.save(basicTable())
      const { automation } = await createAutomationBuilder(config)
        .onAppAction({})
        .createRow({ row: { tableId: table._id!, name: "New row" } })
        .save()
      await config.api.screen.save(
        createAutomationButtonScreen({
          workspaceAppId: workspaceApp._id!,
          automationId: automation._id!,
        })
      )
      const archive = await config.api.project.export(project._id, {
        dependencyIds: [table._id!],
      })
      const imported = await config.api.project.import(archive)
      expect(imported.resources.table).toHaveLength(1)
      expect(imported.resources.automation).toBeUndefined()
    })

    it("discovers the screen automation without changing its membership", async () => {
      const { project } = await config.api.project.create({
        name: "Operations",
      })
      const { workspaceApp } = await config.api.workspaceApp.create(
        structures.workspaceApps.createRequest({
          name: "Ops app",
          url: "/ops-app",
          projectIds: [project._id],
        })
      )
      const automation = await config.createAutomation()

      await config.api.screen.save(
        createAutomationButtonScreen({
          workspaceAppId: workspaceApp._id!,
          automationId: automation._id!,
        })
      )

      const updatedAutomation = await config.api.automation.get(automation._id!)
      expect(updatedAutomation.projectIds).toBeUndefined()
      expect(
        (await config.api.project.dependencies(project._id)).dependencies
      ).toContainEqual(expect.objectContaining({ id: automation._id }))
    })

    it("moves query tools without assigning dependent tables", async () => {
      const {
        sharedProject,
        destinationProject,
        excludedTable,
        addedTable,
        destinationDatasource,
        query,
        agent,
      } = await createQueryMoveFixture()
      const analyseDependencies = jest.fn(
        sdk.resources.analyseResourceDependencies
      )
      const resources = jest.replaceProperty(sdk, "resources", {
        ...sdk.resources,
        analyseResourceDependencies: analyseDependencies,
      })
      try {
        const movedQuery = await config.api.query.save({
          ...query,
          datasourceId: destinationDatasource._id!,
          parameters: [
            ...query.parameters,
            { name: "added", default: `{{ ${addedTable._id}.name }}` },
          ],
        })

        expect(
          (await config.api.table.get(excludedTable._id!)).projectIds
        ).toBeUndefined()
        expect(
          (await config.api.table.get(addedTable._id!)).projectIds
        ).toBeUndefined()
        expect(
          new Set(
            (
              await config.api.datasource.get(destinationDatasource._id!)
            ).projectIds
          )
        ).toEqual(new Set([sharedProject._id, destinationProject._id]))
        const updatedBindings = getQueryToolBindingsForResource({
          datasource: destinationDatasource,
          query: movedQuery,
        })
        const updatedAgent = (await config.api.agent.fetch()).agents.find(
          candidate => candidate._id === agent._id
        )!
        expect(updatedAgent.operations?.[0].promptInstructions).toBe(
          `Use {{ ${updatedBindings.readableBinding} }}.`
        )
        expect(updatedAgent.operations?.[0].enabledTools?.[0].toolName).toBe(
          updatedBindings.runtimeBinding
        )
        expect(analyseDependencies).not.toHaveBeenCalled()
      } finally {
        resources.restore()
      }
    })

    it("keeps table saves successful when a new linked table is missing", async () => {
      const { project } = await config.api.project.create({
        name: "Operations",
      })
      const table = await config.api.table.save({
        ...basicTable(),
        projectIds: [project._id],
      })
      const missingTableId = "ta_missing"

      await config.api.table.save({
        ...table,
        schema: {
          ...table.schema,
          missing: {
            type: FieldType.LINK,
            name: "Missing",
            fieldName: "source",
            relationshipType: RelationshipType.MANY_TO_MANY,
            tableId: missingTableId,
          },
        },
      })

      expect(
        (await config.api.table.get(table._id!)).schema.missing
      ).toMatchObject({ tableId: missingTableId })
    })

    it("does not propagate resource ids from ordinary text", async () => {
      const { project } = await config.api.project.create({
        name: "Operations",
      })
      const datasource = await config.api.datasource.create({
        ...basicDatasource().datasource,
        projectIds: [project._id],
      })
      const agent = await config.api.agent.create({
        name: "Unrelated agent",
        aiconfig: "default",
      })

      await config.api.query.save({
        ...basicQuery(datasource._id!),
        name: `Docs for ${agent._id}.json`,
      })

      const { agents } = await config.api.agent.fetch()
      expect(
        agents.find(candidate => candidate._id === agent._id)?.projectIds
      ).toBeUndefined()
    })
  })

  it("preserves project assignments and exclusions when duplicating resources", async () => {
    const { project } = await config.api.project.create({
      name: "Operations",
    })
    const table = await config.api.table.save(
      basicTable(undefined, { name: "Source table" })
    )
    const { workspaceApp } = await config.api.workspaceApp.create({
      name: "Operations app",
      url: "/operations-app",
    })
    const appDependency = await config.createAutomation()
    await config.api.screen.save(
      createAutomationButtonScreen({
        workspaceAppId: workspaceApp._id!,
        automationId: appDependency._id!,
      })
    )
    const agentDependency = await config.api.datasource.create({
      ...basicDatasource().datasource,
      name: "Agent dependency",
    })
    const agentQuery = await config.api.query.save(
      basicQuery(agentDependency._id!)
    )
    const agentQueryTool = getQueryToolBindingsForResource({
      datasource: agentDependency,
      query: agentQuery,
    })
    const agent = await config.api.agent.createWithOperation(
      { name: "Ops agent" },
      {
        id: "operation_1",
        name: "Run query",
        live: false,
        enabledTools: [
          {
            toolName: agentQueryTool.runtimeBinding,
            executionPrincipal: ToolExecutionPrincipal.REQUESTER,
          },
        ],
        allowKnowledgeSourceDownload: true,
      }
    )
    const automationDependency = await config.api.table.save(
      basicTable(undefined, { name: "Automation dependency" })
    )
    const { automation } = await createAutomationBuilder(config)
      .onAppAction({})
      .createRow({
        row: { tableId: automationDependency._id!, name: "New row" },
      })
      .save()

    for (const resource of [table, workspaceApp, agent, automation]) {
      await config.api.project.updateAssignment(resource._id!, {
        resourceRev: resource._rev!,
        projectIds: [project._id],
      })
    }

    const duplicatedTable = await config.api.table.duplicate(table._id!)
    const { workspaceApp: duplicatedWorkspaceApp } =
      await config.api.workspaceApp.duplicate(workspaceApp._id!)
    const duplicatedAgent = await config.api.agent.duplicate(agent._id!)
    const persistedAutomation = await config.api.automation.get(automation._id!)
    const { automation: duplicatedAutomation } =
      await config.api.automation.update({
        ...persistedAutomation,
        _id: undefined,
        _rev: undefined,
        name: `${persistedAutomation.name} copy`,
        sourceAutomationId: persistedAutomation._id,
      })

    expect(duplicatedTable.projectIds).toEqual([project._id])
    expect(duplicatedWorkspaceApp.projectIds).toEqual([project._id])
    expect(duplicatedAgent.projectIds).toEqual([project._id])
    expect(duplicatedAutomation.projectIds).toEqual([project._id])
    expect(
      (await config.api.automation.get(appDependency._id!)).projectIds
    ).toBeUndefined()
    expect(
      (await config.api.datasource.get(agentDependency._id!)).projectIds
    ).toBeUndefined()
    expect(
      (await config.api.table.get(automationDependency._id!)).projectIds
    ).toBeUndefined()
  })

  it("rejects a table as the source of a duplicated automation", async () => {
    const table = await config.api.table.save(basicTable())
    const { automation } = await createAutomationBuilder(config)
      .onAppAction({})
      .save()
    await config.api.automation.post(
      {
        ...automation,
        _id: undefined,
        _rev: undefined,
        sourceAutomationId: table._id,
      },
      { status: 400, body: { message: "Invalid document ID" } }
    )
  })

  it("restores a duplicated automation without its source", async () => {
    const { project } = await config.api.project.create({
      name: "Operations",
    })
    const dependency = await config.api.table.save(
      basicTable(undefined, { name: "Automation dependency" })
    )
    const { automation: source } = await createAutomationBuilder(config)
      .onAppAction({})
      .createRow({ row: { tableId: dependency._id!, name: "New row" } })
      .save()
    await config.api.project.updateAssignment(source._id!, {
      resourceRev: source._rev!,
      projectIds: [project._id],
    })
    const persistedSource = await config.api.automation.get(source._id!)
    const { automation: duplicate } = await config.api.automation.update({
      ...persistedSource,
      _id: undefined,
      _rev: undefined,
      name: `${persistedSource.name} copy`,
      sourceAutomationId: persistedSource._id,
    })

    await config.api.automation.delete(duplicate)
    await config.api.automation.delete(persistedSource)
    const { automation: restored } = await config.api.automation.update({
      ...duplicate,
      _rev: undefined,
      sourceAutomationId: persistedSource._id,
    })

    expect(restored._id).toBe(duplicate._id)
    expect(restored.projectIds).toEqual([project._id])
    expect(
      (await config.api.table.get(dependency._id!)).projectIds
    ).toBeUndefined()
  })

  it("does not assign dependencies for explicit-id automation creations", async () => {
    const { project } = await config.api.project.create({
      name: "Operations",
    })
    const dependency = await config.api.table.save(
      basicTable(undefined, { name: "Automation dependency" })
    )
    const automation = createAutomationBuilder(config)
      .onAppAction({})
      .createRow({ row: { tableId: dependency._id!, name: "New row" } })
      .build()

    await config.api.automation.post({
      ...automation,
      _id: "au_explicit_id",
      projectIds: [project._id],
    })

    expect(
      (await config.api.table.get(dependency._id!)).projectIds
    ).toBeUndefined()
  })
})
