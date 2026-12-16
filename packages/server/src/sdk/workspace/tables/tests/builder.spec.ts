import { events } from "@budibase/backend-core"
import { FieldType, InternalTable, UserStatus } from "@budibase/types"
import sdk from "../../.."
import TestConfiguration from "../../../../tests/utilities/TestConfiguration"
import type { BuilderTables } from "../builder"

describe("Native table builder operations", () => {
  const config = new TestConfiguration()
  const title = {
    name: "Title",
    type: FieldType.STRING,
    required: true,
  } as const
  const flag = {
    name: "Active",
    type: FieldType.BOOLEAN,
    required: false,
  } as const
  const withTables = (task: (tables: BuilderTables) => Promise<void>) =>
    config.doInContext(undefined, async () =>
      task(
        await sdk.tables.forBuilder({
          user: config.user!,
          workspaceId: config.getDevWorkspaceId(),
        })
      )
    )

  beforeAll(async () => {
    await config.init()
  })
  afterAll(() => config.end())

  it.each([
    { role: "reader", overrides: { builder: {} } },
    {
      role: "inactive admin",
      overrides: { admin: { global: true }, status: UserStatus.INACTIVE },
    },
    { role: "another tenant", overrides: { tenantId: "other" } },
  ])("rejects a $role without going through HTTP", async ({ overrides }) => {
    await config.doInContext(undefined, async () => {
      await expect(
        sdk.tables.forBuilder({
          user: { ...config.user!, ...overrides },
          workspaceId: config.getDevWorkspaceId(),
        })
      ).rejects.toMatchObject({ status: 403 })
    })
  })

  it("rejects production workspaces", async () => {
    await config.doInContext(undefined, async () => {
      await expect(
        sdk.tables.forBuilder({
          user: config.user!,
          workspaceId: config.getProdWorkspaceId(),
        })
      ).rejects.toMatchObject({ status: 403 })
    })
  })

  it("cannot reuse operations in a different workspace", async () => {
    const tables = await config.doInContext(undefined, () =>
      sdk.tables.forBuilder({
        user: config.user!,
        workspaceId: config.getDevWorkspaceId(),
      })
    )
    await config.doInContext(config.getProdWorkspaceId(), async () => {
      await expect(tables.list()).rejects.toMatchObject({ status: 403 })
      await expect(
        tables.create({ name: "Denied", columns: [title] })
      ).rejects.toMatchObject({ status: 403 })
    })
  })

  it.each([
    InternalTable.USER_METADATA,
    "datasource_plus_other__orders",
    "ta_missing",
  ])("excludes %s from reads and edits", tableId =>
    withTables(async tables => {
      await expect(tables.get(tableId)).rejects.toThrow(
        "Native table not found"
      )
      await expect(
        tables.addColumns({
          tableId,
          expectedRevision: "1-old",
          columns: [flag],
        })
      ).rejects.toThrow("Native table not found")
    })
  )

  it.each([
    { name: "Mixed", columns: [flag, title], expected: "Title" },
    { name: "Flags", columns: [flag], expected: undefined },
  ])(
    "chooses an eligible display column for $name",
    ({ name, columns, expected }) =>
      withTables(async tables => {
        const table = await tables.create({ name, columns })
        expect((await tables.get(table._id!)).primaryDisplay).toBe(expected)
      })
  )

  it("rejects a boolean primary display", () =>
    withTables(async tables => {
      await expect(
        tables.create({
          name: "Invalid",
          columns: [flag],
          primaryDisplay: flag.name,
        })
      ).rejects.toThrow("primary display")
    }))

  it("rejects duplicate names and columns regardless of case", () =>
    withTables(async tables => {
      await tables.create({ name: "Tasks", columns: [title] })
      await expect(
        tables.create({ name: "tasks", columns: [title] })
      ).rejects.toThrow("already exists")
      await expect(
        tables.create({
          name: "Other",
          columns: [title, { ...title, name: "title" }],
        })
      ).rejects.toThrow("already exists")
    }))

  it("preserves project assignments and emits events only for successful writes", async () => {
    const { project } = await config.api.project.create({ name: "Operations" })
    await withTables(async tables => {
      jest.clearAllMocks()
      const original = await tables.create({
        name: "Items",
        columns: [title],
        projectIds: [project._id],
      })
      const input = { tableId: original._id!, expectedRevision: original._rev! }
      await expect(
        tables.addColumns({
          ...input,
          columns: [flag, { ...flag, name: "title" }],
        })
      ).rejects.toThrow("already exists")
      const saved = await tables.addColumns({ ...input, columns: [flag] })
      await expect(
        tables.addColumns({ ...input, columns: [{ ...flag, name: "Other" }] })
      ).rejects.toThrow("table changed")
      expect(await tables.get(input.tableId)).toMatchObject({
        _rev: saved._rev,
        projectIds: [project._id],
        schema: { Active: { type: FieldType.BOOLEAN } },
      })
      expect(events.table.created).toHaveBeenCalledWith(original)
      expect(events.table.updated).toHaveBeenCalledTimes(1)
      expect(events.table.updated).toHaveBeenCalledWith(
        expect.objectContaining({
          _rev: original._rev,
          schema: original.schema,
        }),
        saved
      )
    })
  })
})
