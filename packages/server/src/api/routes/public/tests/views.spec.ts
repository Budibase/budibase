import { roles } from "@budibase/backend-core"
import { generator } from "@budibase/backend-core/tests"
import {
  BasicOperator,
  PermissionLevel,
  SortOrder,
  Table,
  UILogicalOperator,
} from "@budibase/types"
import { basicTable } from "../../../../tests/utilities/structures"
import * as setup from "../../tests/utilities"
import { PublicAPIRequest } from "./Request"

describe("check public API security", () => {
  const config = setup.getConfig()
  let request: PublicAPIRequest, table: Table

  beforeAll(async () => {
    await config.init()
    request = await PublicAPIRequest.init(config, await config.globalUser())
    table = (await request.tables.create(basicTable())).data
  })

  function baseView() {
    return {
      name: generator.word(),
      tableId: table._id!,
      query: {},
      schema: {
        name: {
          readonly: true,
          visible: true,
        },
      },
    }
  }

  it("should be able to create a view", async () => {
    await request.views.create(baseView(), { status: 201 })
  })

  it("should be able to create a view with multiple sorts", async () => {
    const sort = [
      {
        field: "name",
        order: SortOrder.ASCENDING,
      },
      {
        field: "createdAt",
        order: SortOrder.DESCENDING,
      },
    ]

    const response = await request.views.create(
      {
        ...baseView(),
        sort,
      },
      { status: 201 }
    )

    expect(response.data.sort).toEqual(sort)
  })

  it("should be able to update a view", async () => {
    const view = await request.views.create(baseView(), { status: 201 })
    const response = await request.views.update(view.data.id, {
      ...view.data,
      name: "new name",
    })
  })

  it("should be able to search views", async () => {
    const viewName = "view to search for"
    const view = await request.views.create(
      {
        ...baseView(),
        name: viewName,
      },
      { status: 201 }
    )
    const results = await request.views.search(viewName, {
      status: 200,
    })
    expect(results.data.length).toEqual(1)
    expect(results.data[0].id).toEqual(view.data.id)
  })

  it("should be able to delete a view", async () => {
    const view = await request.views.create(baseView(), { status: 201 })
    const result = await request.views.destroy(view.data.id, { status: 204 })
    expect(result).toBeDefined()
  })

  it("should be able to search rows through a view", async () => {
    const row1 = await request.rows.create(
      table._id!,
      { name: "hello world" },
      { status: 200 }
    )
    await request.rows.create(table._id!, { name: "foo bar" }, { status: 200 })
    const response = await request.views.create(
      {
        ...baseView(),
        query: {
          logicalOperator: UILogicalOperator.ANY,
          groups: [
            {
              filters: [
                {
                  operator: BasicOperator.STRING,
                  field: "name",
                  value: "hello",
                },
              ],
            },
          ],
        },
      },
      { status: 201 }
    )
    const results = await request.rows.viewSearch(response.data.id, {})
    expect(results.data.length).toEqual(1)
  })

  it("rejects non-builder API keys even with view read permission", async () => {
    const response = await request.views.create(baseView(), { status: 201 })
    await config.api.permission.add({
      roleId: roles.BUILTIN_ROLE_IDS.ADMIN,
      resourceId: response.data.id,
      level: PermissionLevel.READ,
    })
    const user = await config.globalUser({
      builder: { global: false },
      roles: {
        [config.getProdWorkspaceId()]: roles.BUILTIN_ROLE_IDS.BASIC,
      },
    })
    const restrictedRequest = await PublicAPIRequest.init(config, user)

    const adminUser = await config.globalUser({
      builder: { global: false },
      roles: {
        [config.getProdWorkspaceId()]: roles.BUILTIN_ROLE_IDS.ADMIN,
      },
    })
    const adminRequest = await PublicAPIRequest.init(config, adminUser)
    await adminRequest.rows.viewSearch(response.data.id, {}, { status: 403 })

    await restrictedRequest.rows.viewSearch(
      response.data.id,
      {},
      {
        status: 403,
      }
    )
  })

  it("uses the saved view sort when the request does not specify one", async () => {
    const prefix = generator.guid()
    await request.rows.create(
      table._id!,
      { name: `${prefix}-a` },
      { status: 200 }
    )
    await request.rows.create(
      table._id!,
      { name: `${prefix}-b` },
      { status: 200 }
    )
    const response = await request.views.create(
      {
        ...baseView(),
        sort: {
          field: "name",
          order: SortOrder.DESCENDING,
        },
        query: {
          logicalOperator: UILogicalOperator.ALL,
          groups: [
            {
              filters: [
                {
                  operator: BasicOperator.STRING,
                  field: "name",
                  value: prefix,
                },
              ],
            },
          ],
        },
      },
      { status: 201 }
    )

    const results = await request.rows.viewSearch(response.data.id, {})

    expect(results.data.map(row => row.name)).toEqual([
      `${prefix}-b`,
      `${prefix}-a`,
    ])
  })
})
