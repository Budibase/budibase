import { context, roles } from "@budibase/backend-core"
import {
  BuiltinPermissionID,
  DocumentType,
  FieldType,
  PermissionLevel,
  SourceName,
  type Workspace,
} from "@budibase/types"
import sdk from "../../../sdk"
import * as setup from "./utilities"

describe("workspace document IDs", () => {
  const request = setup.getRequest()
  const config = setup.getConfig()

  beforeAll(async () => {
    await config.init()
  })

  afterAll(setup.afterAll)

  async function expectBasicRoleStaysRestricted() {
    const table = await config.createTable()
    await config.publish()
    const basicHeaders = await config.basicRoleHeaders()
    const rowsUrl = `/api/${table._id}/rows`

    await request.get(rowsUrl).set(basicHeaders).expect(403)

    return async () => {
      await request.get(rowsUrl).set(basicHeaders).expect(403)
    }
  }

  it("rejects a layout with a built-in role document ID", async () => {
    await config.newTenant()
    const checkAccess = await expectBasicRoleStaysRestricted()

    await request
      .post("/api/layouts")
      .set(config.defaultHeaders({}, true))
      .send({
        ...setup.structures.basicLayout(),
        _id: "role_PUBLIC",
        version: "name",
        permissionId: BuiltinPermissionID.PUBLIC,
        inherits: roles.BUILTIN_ROLE_IDS.ADMIN,
      })
      .expect(400)

    await checkAccess()
  })

  it("rejects a datasource with a built-in role document ID", async () => {
    await config.newTenant()
    const checkAccess = await expectBasicRoleStaysRestricted()

    await request
      .post("/api/datasources")
      .set(config.defaultHeaders({}, true))
      .send({
        datasource: {
          _id: "role_PUBLIC",
          name: "forged datasource",
          source: SourceName.POSTGRES,
          config: {},
          version: "name",
          permissionId: BuiltinPermissionID.PUBLIC,
          inherits: roles.BUILTIN_ROLE_IDS.ADMIN,
        },
        fetchSchema: false,
      })
      .expect(400)

    await checkAccess()
  })

  it("rejects built-in role IDs through other document save routes", async () => {
    await config.newTenant()
    const checkAccess = await expectBasicRoleStaysRestricted()
    const headers = config.defaultHeaders()
    const workspaceApp = (
      await config.api.workspaceApp.fetch()
    ).workspaceApps.find(app => app.isDefault)!
    const datasource = await config.createDatasource()

    const screenResponse = await request
      .post("/api/screens")
      .set(headers)
      .send({
        ...setup.structures.basicScreen(),
        _id: "role_PUBLIC",
        workspaceAppId: workspaceApp._id,
      })
      .expect(400)
    expect(screenResponse.body.message).toBe("Invalid document ID")

    const workspaceAppResponse = await request
      .put("/api/workspaceApp/role_PUBLIC")
      .set(headers)
      .send({
        _id: "role_PUBLIC",
        _rev: workspaceApp._rev,
        name: workspaceApp.name,
        url: workspaceApp.url,
        navigation: workspaceApp.navigation,
        disabled: workspaceApp.disabled,
      })
      .expect(400)
    expect(workspaceAppResponse.body.message).toBe("Invalid document ID")

    const queryResponse = await request
      .post("/api/queries")
      .set(headers)
      .send({
        ...setup.structures.basicQuery(datasource._id),
        _id: "role_PUBLIC",
      })
      .expect(400)
    expect(queryResponse.body.message).toBe("Invalid document ID")

    const automationResponse = await request
      .post("/api/automations")
      .set(headers)
      .send({
        ...setup.structures.basicAutomation(),
        _id: "role_PUBLIC",
      })
      .expect(400)
    expect(automationResponse.body.message).toBe("Invalid document ID")

    const tableResponse = await request
      .post("/api/tables")
      .set(headers)
      .send({
        ...setup.structures.basicTable(),
        _id: "role_PUBLIC",
      })
      .expect(400)
    expect(tableResponse.body.message).toBe("Invalid table ID")

    await checkAccess()
  })

  it.each([
    "role_PUBLIC",
    "datasource_123",
    "datasource_plus_123__",
    "datasource_plus___table",
  ])("rejects invalid table ID %s in single and batch SDK reads", async id => {
    await expect(sdk.tables.getTable(id)).rejects.toThrow("Invalid table ID")
    await expect(sdk.tables.getTables(["ta_users", id])).rejects.toThrow(
      "Invalid table ID"
    )
  })

  it("rejects wrong-type query and table reads by a BASIC app user", async () => {
    await config.newTenant()
    const password = "local-test-datasource-password"
    const datasource = await config.api.datasource.create({
      ...setup.structures.basicDatasourcePlus().datasource,
      config: { password },
    })
    const query = await config.createQuery(
      setup.structures.basicQuery(datasource._id!)
    )
    const table = await config.createTable()
    await config.api.permission.add({
      roleId: roles.BUILTIN_ROLE_IDS.BASIC,
      resourceId: table._id!,
      level: PermissionLevel.READ,
    })
    await config.publish()
    const basicHeaders = await config.basicRoleHeaders()

    const wrongQueryResponse = await request
      .get(`/api/queries/${datasource._id}`)
      .set(basicHeaders)
      .expect(404)
    expect(wrongQueryResponse.body.message).toBe("Query not found")
    expect(wrongQueryResponse.text).not.toContain(password)

    const validQueryResponse = await request
      .get(`/api/queries/${query._id}`)
      .set(basicHeaders)
      .expect(200)
    expect(validQueryResponse.body._id).toBe(query._id)

    for (const id of [query._id, datasource._id]) {
      const response = await request
        .get(`/api/tables/${id}`)
        .set(basicHeaders)
        .expect(400)
      expect(response.body.message).toBe("Invalid table ID")
      expect(response.text).not.toContain(password)
    }

    const validTableResponse = await request
      .get(`/api/tables/${table._id}`)
      .set(basicHeaders)
      .expect(200)
    expect(validTableResponse.body._id).toBe(table._id)
  })

  it.each([
    "datasource_123",
    "datasource_123__",
    "datasource_plus_123",
    "datasource_plus___table",
  ])("rejects malformed external table ID %s", async id => {
    await config.newTenant()
    const headers = config.defaultHeaders({}, true)

    const saveResponse = await request
      .post("/api/tables")
      .set(headers)
      .send({
        ...setup.structures.basicTable(),
        _id: id,
      })
      .expect(400)
    expect(saveResponse.body.message).toBe("Invalid table ID")

    const deleteResponse = await request
      .delete(`/api/tables/${id}/1-test`)
      .set(headers)
      .expect(400)
    expect(deleteResponse.body.message).toBe("Invalid table ID")
  })

  it("restricts preserved row IDs to the target table during row import", async () => {
    await config.newTenant()
    const table = await config.createTable(
      setup.structures.basicTable(undefined, {
        schema: {
          inherits: {
            name: "inherits",
            type: FieldType.STRING,
          },
          permissionId: {
            name: "permissionId",
            type: FieldType.STRING,
          },
        },
      })
    )
    const otherTable = await config.createTable(undefined, {
      skipReassigning: true,
    })
    await config.publish()

    await request
      .post(`/api/tables/${table._id}/import`)
      .set(config.defaultHeaders({}, true))
      .send({
        rows: [
          {
            _id: "role_PUBLIC",
            version: "name",
            permissionId: BuiltinPermissionID.PUBLIC,
            inherits: roles.BUILTIN_ROLE_IDS.ADMIN,
          },
        ],
        identifierFields: ["_id"],
      })
      .expect(400)

    await request
      .post(`/api/tables/${table._id}/import`)
      .set(config.defaultHeaders({}, true))
      .send({
        rows: [{ _id: `ro_${otherTable._id}_forged` }],
        identifierFields: ["_id"],
      })
      .expect(400)

    await request
      .post(`/api/tables/${table._id}/import`)
      .set(config.defaultHeaders({}, true))
      .send({
        rows: [{ _id: 123 }],
        identifierFields: ["_id"],
      })
      .expect(400)

    const validRowId = `ro_${table._id}_preserved`
    await request
      .post(`/api/tables/${table._id}/import`)
      .set(config.defaultHeaders({}, true))
      .send({
        rows: [{ _id: validRowId, name: "valid row" }],
        identifierFields: ["_id"],
      })
      .expect(200)

    const response = await request
      .get(`/api/${table._id}/rows/${validRowId}`)
      .set(config.defaultHeaders({}, true))
      .expect(200)
    expect(response.body).toEqual(
      expect.objectContaining({
        _id: validRowId,
        name: "valid row",
        tableId: table._id,
      })
    )
  })

  it("rejects deletion of a role document through other document routes", async () => {
    await config.newTenant()
    const headers = config.defaultHeaders({}, true)

    for (const path of [
      "/api/layouts/role_PUBLIC/1-test",
      "/api/screens/role_PUBLIC/1-test",
      "/api/workspaceApp/role_PUBLIC/1-test",
      "/api/datasources/role_PUBLIC/1-test",
      "/api/queries/role_PUBLIC/1-test",
      "/api/tables/role_PUBLIC/1-test",
      "/api/automations/role_PUBLIC/1-test",
    ]) {
      await request.delete(path).set(headers).expect(400)
    }
  })

  it("ignores forged builtin hierarchy and permission fields already in the database", async () => {
    await config.newTenant()
    const checkAccess = await expectBasicRoleStaysRestricted()

    await context.doInWorkspaceContext(
      config.getProdWorkspaceId(),
      async () => {
        const db = context.getWorkspaceDB()
        const metadata = await db.get<Workspace>(
          DocumentType.WORKSPACE_METADATA
        )
        metadata.creationVersion = "3.0.0"
        await db.put(metadata)

        const existing = await db.tryGet("role_PUBLIC")
        await db.put({
          _id: "role_PUBLIC",
          _rev: existing?._rev,
          name: "PUBLIC",
          version: "name",
          permissionId: BuiltinPermissionID.ADMIN,
          inherits: roles.BUILTIN_ROLE_IDS.ADMIN,
        })
        const existingPower = await db.tryGet("role_POWER")
        await db.put({
          _id: "role_POWER",
          _rev: existingPower?._rev,
          name: "POWER",
          version: "name",
          permissionId: BuiltinPermissionID.ADMIN,
          inherits: roles.BUILTIN_ROLE_IDS.ADMIN,
        })
        const existingBuilder = await db.tryGet("role_BUILDER")
        await db.put({
          _id: "role_BUILDER",
          _rev: existingBuilder?._rev,
          name: "BUILDER",
          version: "name",
          permissionId: BuiltinPermissionID.PUBLIC,
          inherits: roles.BUILTIN_ROLE_IDS.ADMIN,
        })

        const allRoles = await roles.getAllRoles()
        const publicRole = allRoles.find(
          role => role._id === roles.BUILTIN_ROLE_IDS.PUBLIC
        )
        expect(publicRole?.permissionId).toBe(BuiltinPermissionID.PUBLIC)
        expect(publicRole?.inherits).toBeUndefined()
        expect(
          allRoles.find(role => role._id === roles.BUILTIN_ROLE_IDS.POWER)
        ).toBeUndefined()
        expect(allRoles.find(role => role._id === "BUILDER")).toBeUndefined()
        expect(await roles.getRole("BUILDER")).toEqual(
          expect.objectContaining({
            permissionId: BuiltinPermissionID.ADMIN,
            inherits: undefined,
          })
        )
        expect(
          await roles.getUserRoleIdHierarchy(roles.BUILTIN_ROLE_IDS.BASIC)
        ).not.toContain(roles.BUILTIN_ROLE_IDS.ADMIN)

        const powerHierarchy = await roles.getUserRoleHierarchy(
          roles.BUILTIN_ROLE_IDS.POWER
        )
        expect(powerHierarchy[0]).toEqual(
          expect.objectContaining({
            permissionId: BuiltinPermissionID.POWER,
            inherits: roles.BUILTIN_ROLE_IDS.BASIC,
          })
        )
        expect(powerHierarchy.map(role => role._id)).not.toContain(
          roles.BUILTIN_ROLE_IDS.ADMIN
        )
      }
    )

    await checkAccess()
  })
})
