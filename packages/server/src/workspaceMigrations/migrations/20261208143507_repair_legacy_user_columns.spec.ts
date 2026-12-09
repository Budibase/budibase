import { context } from "@budibase/backend-core"
import { FieldType, type Row, type Table } from "@budibase/types"
import { handleSearchIndexes } from "../../api/controllers/table/utils"
import {
  generateUserMetadataID,
  generateRowID,
  InternalTables,
} from "../../db/utils"
import sdk from "../../sdk"
import TestConfiguration from "../../tests/utilities/TestConfiguration"
import { processMigrations } from "../migrationsProcessor"
import migration from "./20261208143507_repair_legacy_user_columns"

const tableId = InternalTables.USER_METADATA

describe("repair legacy End users columns", () => {
  const config = new TestConfiguration()

  beforeEach(() => config.init())
  afterAll(() => config.end())

  it("preserves both emails, restores missing built-ins and saves the new order", async () => {
    const userId = "us_example"
    const rowId = generateUserMetadataID(userId)
    await config.doInContext(config.getDevWorkspaceId(), async () => {
      const db = context.getWorkspaceDB()
      const table = await db.get<Table>(tableId)
      for (const [key, label] of Object.entries({
        email: "Email",
        firstName: "First name",
        lastName: "Last name",
        status: "Status",
        roleId: "Role",
      })) {
        const field = { ...table.schema[key], fieldName: key, name: label }
        table.schema[label] = field
        table.schema[key] = field
      }
      delete table.schema.roleId
      table.schema.Region = { name: "Region", type: FieldType.STRING }
      await db.put(table)
      await db.put({
        _id: rowId,
        tableId,
        email: "login@example.com",
        Email: "contact@example.com",
        Role: "ADMIN",
        Region: "North",
      })
      await migration()
      await migration()
    })

    const table = await config.api.table.get(tableId)
    table.schema.firstName.order = 2
    await config.api.table.save(table, { status: 200 })
    const reopened = await config.api.table.get(tableId)
    expect(Object.keys(reopened.schema).sort()).toEqual(
      ["email", "firstName", "lastName", "status", "roleId", "Region"].sort()
    )
    expect(reopened.schema.firstName).toMatchObject({
      name: "firstName",
      order: 2,
    })
    const tables = await config.api.table.fetch()
    const details = tables.find(table => table.name === "Legacy user details")!
    const copied = await config.api.row.fetch(details._id!)
    expect(copied).toMatchObject([
      { userId, Email: "contact@example.com", Role: "ADMIN" },
    ])
    await config.doInContext(config.getDevWorkspaceId(), async () => {
      const source = await context.getWorkspaceDB().get<Row>(rowId)
      expect(source).toMatchObject({
        email: "login@example.com",
        Email: "contact@example.com",
        Region: "North",
      })
      expect(source.roleId).toBeUndefined()
    })
  })

  it("recovers local values independently in published and development workspaces", async () => {
    const dev = config.getDevWorkspaceId()
    const prod = config.getProdWorkspaceId()
    for (const workspace of [prod, dev]) {
      await config.doInContext(workspace, async () => {
        const db = context.getWorkspaceDB()
        const table = await db.get<Table>(tableId)
        const field = {
          ...table.schema.firstName,
          name: "First name",
          fieldName: "firstName",
        }
        table.schema["First name"] = field
        await db.put(table)
        await db.put({
          _id: generateUserMetadataID("us_example"),
          tableId,
          "First name": workspace,
        })
      })
    }
    await config.doInContext(dev, () =>
      processMigrations(dev, [{ id: "test_repair", func: migration }])
    )
    for (const workspace of [prod, dev]) {
      await config.doInContext(workspace, async () => {
        const db = context.getWorkspaceDB()
        const tables = await sdk.tables.getAllInternalTables()
        const details = tables.find(
          table => table.name === "Legacy user details"
        )!
        const row = await db.get<Row>(generateRowID(details._id!, "us_example"))
        expect(row["First name"]).toBe(workspace)
      })
    }
  })

  it("repairs a display label saved as the built-in name before another save can rename the key", async () => {
    await config.doInContext(config.getDevWorkspaceId(), async () => {
      const db = context.getWorkspaceDB()
      const table = await db.get<Table>(tableId)
      table.schema.email.name = "Email"
      await db.put(table)
      await migration()
      expect((await db.get<Table>(tableId)).schema.email.name).toBe("email")
    })
  })

  it("rebuilds the Users search index with canonical fields in their original order", async () => {
    await config.doInContext(config.getDevWorkspaceId(), async () => {
      const db = context.getWorkspaceDB()
      const table = await db.get<Table>(tableId)
      const legacyName = {
        ...table.schema.firstName,
        name: "First name",
        fieldName: "firstName",
      }
      table.schema["First name"] = legacyName
      table.schema.Role = { name: "Role", type: FieldType.STRING }
      table.indexes = ["First name", "Role", "firstName"]
      await db.put(table)
      await handleSearchIndexes(table)

      await migration()

      expect((await db.getIndexes()).indexes).toContainEqual(
        expect.objectContaining({
          name: `search:${tableId}`,
          def: { fields: [{ firstName: "asc" }, { Role: "asc" }] },
        })
      )
      expect((await db.get<Table>(tableId)).indexes).toEqual([
        "firstName",
        "Role",
      ])
    })
  })

  it("keeps a custom field that happens to have the same label", async () => {
    await config.doInContext(config.getDevWorkspaceId(), async () => {
      const db = context.getWorkspaceDB()
      const table = await db.get<Table>(tableId)
      table.schema.Role = { type: FieldType.STRING, name: "Role" }
      const { rev } = await db.put(table)
      await migration()
      expect((await db.get<Table>(tableId))._rev).toBe(rev)
    })
  })
})
