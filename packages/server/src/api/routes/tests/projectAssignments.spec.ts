import { structures } from "@budibase/backend-core/tests"
import { getQueryToolBindings } from "@budibase/shared-core"
import {
  INTERNAL_TABLE_SOURCE_ID,
  InternalTable,
  ToolExecutionPrincipal,
  ToolType,
} from "@budibase/types"
import { buildExternalTableId } from "../../../integrations/utils"
import sdk from "../../../sdk"
import TestConfiguration from "../../../tests/utilities/TestConfiguration"
import { setupDefaultCompletionsAIConfig } from "../../../tests/utilities/aiConfig"
import {
  basicDatasource,
  basicQuery,
} from "../../../tests/utilities/structures"

describe("project dependency assignments", () => {
  const config = new TestConfiguration()

  beforeEach(async () => {
    await config.newTenant()
  })

  afterAll(() => config.end())

  const createApp = async () => {
    const { workspaceApp } = await config.api.workspaceApp.create(
      structures.workspaceApps.createRequest({
        name: "Ops app",
        url: "/ops-app",
      })
    )
    return workspaceApp
  }

  it("rejects a project deleted before assignment", async () => {
    const { project } = await config.api.project.create({
      name: "Operations",
    })
    const workspaceApp = await createApp()

    await config.api.project.delete(project._id, project._rev)

    await config.api.project.updateAssignment(
      workspaceApp._id!,
      {
        resourceRev: workspaceApp._rev!,
        projectIds: [project._id],
      },
      { status: 404 }
    )

    expect(
      (await config.api.workspaceApp.find(workspaceApp._id!)).projectIds
    ).toBeUndefined()
  })

  it("accepts only one assignment when two saves use the same revision", async () => {
    const workspaceApp = await createApp()
    const { project: first } = await config.api.project.create({
      name: "First",
    })
    const { project: second } = await config.api.project.create({
      name: "Second",
    })
    const responses = await Promise.all(
      [first, second].map(async project => {
        const projectIds = [project._id]
        const resourceId = workspaceApp._id!
        return config
          .request!.put(`/api/projects/assignments/${resourceId}`)
          .set(config.defaultHeaders())
          .send({
            resourceRev: workspaceApp._rev,
            projectIds,
          })
      })
    )
    expect(responses.map(response => response.status).sort()).toEqual([
      200, 409,
    ])
    const winner = responses.find(response => response.status === 200)
    expect(
      (await config.api.workspaceApp.find(workspaceApp._id!)).projectIds
    ).toEqual(winner?.body.projectIds)
  })

  it("rejects a mismatched root revision", async () => {
    const { project } = await config.api.project.create({
      name: "Operations",
    })
    const workspaceApp = await createApp()
    await config.api.project.updateAssignment(
      workspaceApp._id!,
      {
        resourceRev: "mismatched-revision",
        projectIds: [project._id],
      },
      { status: 409 }
    )
    expect(
      (await config.api.workspaceApp.find(workspaceApp._id!)).projectIds
    ).toBeUndefined()
  })

  it("rejects non-project document ids through the assignment SDK", async () => {
    const datasource = await config.api.datasource.create(
      basicDatasource().datasource
    )
    const workspaceApp = await createApp()

    await config.doInContext(config.getDevWorkspaceId(), async () => {
      await expect(
        sdk.projects.updateAssignment({
          resourceId: workspaceApp._id!,
          resourceRev: workspaceApp._rev!,
          projectIds: [datasource._id!],
        })
      ).rejects.toThrow(`Project '${datasource._id}' not found.`)
    })

    expect(
      (await config.api.workspaceApp.find(workspaceApp._id!)).projectIds
    ).toBeUndefined()
  })

  it("rejects resources that cannot be assigned directly to projects", async () => {
    const { project } = await config.api.project.create({
      name: "Operations",
    })
    const datasource = await config.api.datasource.create(
      basicDatasource().datasource
    )
    const query = await config.api.query.save(basicQuery(datasource._id!))
    const externalTableId = buildExternalTableId(
      datasource._id!,
      "External table"
    )

    for (const resourceId of [
      query._id!,
      externalTableId,
      InternalTable.USER_METADATA,
      INTERNAL_TABLE_SOURCE_ID,
    ]) {
      await config.api.project.updateAssignment(
        resourceId,
        { resourceRev: query._rev!, projectIds: [project._id] },
        { status: 400 }
      )
    }
  })

  it("includes a datasource's queries in project dependencies when the datasource is assigned", async () => {
    const { project } = await config.api.project.create({
      name: "Operations",
    })
    const datasource = await config.api.datasource.create({
      ...basicDatasource().datasource,
      projectIds: [project._id],
    })
    const query = await config.api.query.save(basicQuery(datasource._id!))

    const { body } = await config.api.resource.getResourceDependencies()
    expect(body.resources[project._id].dependencies).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: datasource._id,
          type: "datasource",
        }),
        expect.objectContaining({
          id: query._id,
          type: "query",
        }),
      ])
    )
  })

  it("finds datasource dependencies through agent query tools", async () => {
    const cleanupAIConfig = await setupDefaultCompletionsAIConfig(
      config,
      "default"
    )
    try {
      const { project } = await config.api.project.create({
        name: "Operations",
      })
      const datasource = await config.api.datasource.create(
        basicDatasource().datasource
      )
      const query = await config.api.query.save(basicQuery(datasource._id!))
      const bindings = getQueryToolBindings({
        sourceType: ToolType.DATASOURCE_QUERY,
        sourceLabel: datasource.name,
        queryName: query.name,
        queryId: query._id!,
      })
      const agent = await config.api.agent.createWithOperation(
        { name: "Query agent" },
        {
          id: "operation_1",
          name: "Run query",
          live: false,
          promptInstructions: `Use {{ ${bindings.readableBinding} }}.`,
          enabledTools: [
            {
              toolName: bindings.runtimeBinding,
              executionPrincipal: ToolExecutionPrincipal.ADMIN,
            },
          ],
          allowKnowledgeSourceDownload: true,
        }
      )

      await config.api.project.updateAssignment(agent._id!, {
        resourceRev: agent._rev!,
        projectIds: [project._id],
      })
      const preview = await config.api.project.dependencies(project._id)
      expect(preview.dependencies).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: datasource._id }),
        ])
      )
    } finally {
      await cleanupAIConfig()
    }
  })
})
