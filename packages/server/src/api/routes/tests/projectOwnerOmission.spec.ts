import { SourceName, RestAuthType } from "@budibase/types"
import TestConfiguration from "../../../tests/utilities/TestConfiguration"
import {
  basicDatasource,
  basicQuery,
  basicTable,
  createQueryScreen,
  createViewScreen,
} from "../../../tests/utilities/structures"

describe("Project package ownership", () => {
  const config = new TestConfiguration()

  beforeEach(async () => config.newTenant())
  afterAll(() => config.end())

  const createProjectAppWithUnassignedQueryDatasource = async () => {
    const { project } = await config.api.project.create({ name: "Support" })
    const datasource = await config.api.datasource.create({
      ...basicDatasource().datasource,
      source: SourceName.REST,
      config: {
        url: "https://example.com",
        authConfigs: [
          {
            _id: "auth_export",
            name: "API",
            type: RestAuthType.BEARER,
            config: { token: "private" },
          },
        ],
      },
    })
    const query = await config.api.query.save(basicQuery(datasource._id!))
    const { workspaceApp } = await config.api.workspaceApp.create({
      name: "Support app",
      url: "/support",
      projectIds: [project._id],
    })
    await config.api.screen.save({
      ...createQueryScreen(datasource._id!, query),
      workspaceAppId: workspaceApp._id,
    })

    return project
  }

  const createProjectAppWithUnassignedRowActionTable = async () => {
    const { project } = await config.api.project.create({ name: "Support" })
    const table = await config.api.table.save(basicTable())
    await config.api.rowAction.save(table._id!, { name: "Approve" })
    const view = await config.api.viewV2.create({
      tableId: table._id!,
      name: "Open tickets",
    })
    const { workspaceApp } = await config.api.workspaceApp.create({
      name: "Support app",
      url: "/support",
      projectIds: [project._id],
    })
    await config.api.screen.save({
      ...createViewScreen(view),
      workspaceAppId: workspaceApp._id,
    })

    return project
  }

  it("drops a removed reference even when an earlier export selection includes it", async () => {
    const { project } = await config.api.project.create({ name: "Support" })
    const { project: sales } = await config.api.project.create({
      name: "Sales",
    })
    const datasource = await config.api.datasource.create({
      ...basicDatasource().datasource,
      projectIds: [sales._id],
    })
    const query = await config.api.query.save(basicQuery(datasource._id!))
    const { workspaceApp } = await config.api.workspaceApp.create({
      name: "Support app",
      url: "/support",
      projectIds: [project._id],
    })
    const screen = await config.api.screen.save({
      ...createQueryScreen(datasource._id!, query),
      workspaceAppId: workspaceApp._id,
    })
    const preview = await config.api.project.dependencies(project._id)
    await config.api.screen.destroy(screen._id!, screen._rev!)
    const archive = await config.api.project.export(project._id, {
      dependencyIds: preview.dependencies.map(resource => resource.id),
    })
    const imported = await config.api.project.import(archive)
    expect(imported.resources.datasource).toBeUndefined()
    expect(
      (await config.api.project.dependencies(project._id)).dependencies
    ).toEqual([])
    expect(
      (await config.api.datasource.get(datasource._id!)).projectIds
    ).toEqual([sales._id])
  })

  it("exports a selected datasource with its queries without turning it into a member", async () => {
    const project = await createProjectAppWithUnassignedQueryDatasource()
    const { dependencies } = await config.api.project.dependencies(project._id)
    const archive = await config.api.project.export(project._id, {
      dependencyIds: dependencies.map(resource => resource.id),
    })
    const imported = await config.api.project.import(archive)
    expect(imported.resources.query).toHaveLength(1)
    expect(imported.resources.datasource).toHaveLength(1)
    const datasource = await config.api.datasource.get(
      imported.resources.datasource![0]
    )
    expect(datasource.projectIds).toBeUndefined()
    expect(imported.requirements).toContainEqual(
      expect.objectContaining({
        type: "datasource_secrets",
        resourceId: imported.resources.datasource![0],
      })
    )
    expect(
      (await config.api.project.dependencies(imported.project._id)).dependencies
    ).toContainEqual(
      expect.objectContaining({ id: imported.resources.datasource![0] })
    )
  })

  it("imports the app without its excluded query datasource and reports the missing dependency", async () => {
    const project = await createProjectAppWithUnassignedQueryDatasource()

    const archive = await config.api.project.export(project._id)
    const imported = await config.api.project.import(archive)

    expect(imported.resources.workspace_app).toHaveLength(1)
    expect(imported.resources.query).toBeUndefined()
    expect(imported.resources.datasource).toBeUndefined()
    expect(imported.unsupportedContent).toContainEqual(
      expect.objectContaining({ type: "excluded_dependency" })
    )
  })

  it("offers the table as a dependency without a separate row action automation", async () => {
    const project = await createProjectAppWithUnassignedRowActionTable()
    const { dependencies } = await config.api.project.dependencies(project._id)
    expect(dependencies.map(resource => resource.type)).toEqual(["table"])
  })

  it("imports the app without its excluded row action table and reports the missing dependency", async () => {
    const project = await createProjectAppWithUnassignedRowActionTable()

    const archive = await config.api.project.export(project._id)
    const imported = await config.api.project.import(archive)

    expect(imported.resources.workspace_app).toHaveLength(1)
    expect(imported.resources.row_action).toBeUndefined()
    expect(imported.resources.table).toBeUndefined()
    expect(imported.resources.automation).toBeUndefined()
    expect(imported.unsupportedContent).toContainEqual(
      expect.objectContaining({ type: "excluded_dependency" })
    )
  })
})
