import { context } from "@budibase/backend-core"
import { FieldType } from "@budibase/types"
import type {
  Component,
  Screen,
  Table,
  TableSchema,
  WorkspaceApp,
} from "@budibase/types"
import { z } from "zod"
import sdk from "../sdk"

const route = "/request"
const appPrefix = "/mcp-request-"
const formComponent = "@budibase/standard-components/formblock"

const fieldName = z
  .string()
  .trim()
  .regex(/^[A-Za-z][A-Za-z0-9 ]{0,39}$/)
  .refine(
    name => !Object.prototype.hasOwnProperty.call(Object.prototype, name),
    "Reserved field name"
  )
export const appInput = z.object({ appId: z.string().min(1) })

const revision = z.string().min(1)
export const updateTableInput = z.strictObject({
  tableId: z.string().min(1),
  expectedRevision: revision,
  patches: z
    .array(
      z.strictObject({
        op: z.literal("add_column"),
        name: fieldName,
        type: z.literal("string"),
        required: z.literal(false),
      })
    )
    .min(1)
    .max(12),
})
export const updateScreenInput = z.strictObject({
  screenId: z.string().min(1),
  expectedRevision: revision,
  patches: z
    .array(
      z.strictObject({
        op: z.literal("bind_form_field"),
        componentId: z.string().min(1),
        columnName: fieldName,
      })
    )
    .min(1)
    .max(12),
})

const formFields = z.array(
  z.union([z.string(), z.looseObject({ name: z.string() })])
)

const column = ({ name }: { name: string }): TableSchema[string] => ({
  name,
  type: FieldType.STRING,
  constraints: { type: "string", presence: false },
})

const findScreen = async (app: WorkspaceApp) =>
  (
    await sdk.screens.fetch(undefined, { repairMissingWorkspaceAppId: false })
  ).find(
    screen =>
      screen.workspaceAppId === app._id && screen.routing.route === route
  )

const getForm = (screen: Screen) => {
  const form = screen.props._children?.find(
    child => child._component === formComponent
  )
  const dataSource = z
    .object({
      type: z.literal("table"),
      tableId: z.string(),
      resourceId: z.string(),
    })
    .safeParse(form?.dataSource)
  if (
    !form ||
    !dataSource.success ||
    dataSource.data.tableId !== dataSource.data.resourceId
  ) {
    throw new Error("The screen no longer has the expected request form.")
  }
  return { form, tableId: dataSource.data.tableId }
}

const describe = ({
  app,
  screen,
  table,
  form,
}: {
  app: WorkspaceApp
  screen: Screen
  table: Table
  form: Component
}) => ({
  name: app.name,
  appId: app._id,
  screenId: screen._id,
  screenRevision: screen._rev,
  tableId: table._id,
  tableRevision: table._rev,
  formComponentId: form._id,
  formFields: formFields
    .parse(form.fields)
    .map(field =>
      typeof field === "string"
        ? { name: field, active: true }
        : { name: field.name, active: field.active !== false }
    ),
  fields: Object.values(table.schema)
    .filter(field => !field.autocolumn)
    .map(field => ({
      name: field.name,
      type: field.type,
      required: !!field.constraints?.presence,
    })),
  builderPath: `/builder/workspace/${context.getWorkspaceId()}/design/${app._id}/${screen._id}`,
})

export const listRequestApps = async () =>
  (await sdk.workspaceApps.fetch())
    .filter(app => app.url.startsWith(appPrefix))
    .map(app => ({ appId: app._id, name: app.name }))

const load = async ({ appId }: z.infer<typeof appInput>) => {
  const app = (await sdk.workspaceApps.fetch()).find(
    app => app._id === appId && app.url.startsWith(appPrefix)
  )
  const screen = app && (await findScreen(app))
  if (!app || !screen) {
    throw new Error("Request form not found in the configured workspace.")
  }
  const { form, tableId } = getForm(screen)
  const table = (await sdk.tables.getAllInternalTables()).find(
    table => table._id === tableId && table.name.endsWith(` (${app._id})`)
  )
  if (!table) {
    throw new Error("The form is no longer bound to a native Budibase table.")
  }
  return { app, screen, form, table }
}

export const getRequestApp = async (input: z.infer<typeof appInput>) =>
  describe(await load(input))

export const updateTable = async ({
  tableId,
  expectedRevision,
  patches,
}: z.infer<typeof updateTableInput>) =>
  sdk.projects.doWithProjectAssignmentsLock(async () => {
    const apps = await listRequestApps()
    const table = (await sdk.tables.getAllInternalTables()).find(
      table =>
        table._id === tableId &&
        apps.some(app => table.name === `${app.name} requests (${app.appId})`)
    )
    if (!table) {
      throw new Error("Request table not found in the configured workspace.")
    }
    if (table._rev !== expectedRevision) {
      throw new Error("The table changed. Inspect it again before editing.")
    }

    const names = new Set(
      Object.keys(table.schema).map(name => name.toLowerCase())
    )
    for (const patch of patches) {
      const key = patch.name.toLowerCase()
      if (names.has(key)) {
        throw new Error(`Column "${patch.name}" already exists.`)
      }
      names.add(key)
      table.schema[patch.name] = column(patch)
    }
    await sdk.tables.update(table)
    const saved = await sdk.tables.getTable(tableId)
    return {
      tableId,
      tableRevision: saved._rev,
      addedColumns: patches.map(patch => patch.name),
    }
  })

export const updateScreen = async ({
  screenId,
  expectedRevision,
  patches,
}: z.infer<typeof updateScreenInput>) =>
  sdk.projects.doWithProjectAssignmentsLock(async () => {
    const apps = await listRequestApps()
    const target = (
      await sdk.screens.fetch(undefined, { repairMissingWorkspaceAppId: false })
    ).find(
      screen =>
        screen._id === screenId &&
        screen.routing.route === route &&
        apps.some(app => app.appId === screen.workspaceAppId)
    )
    if (!target) {
      throw new Error("Request screen not found in the configured workspace.")
    }
    const { app, screen, form, table } = await load({
      appId: target.workspaceAppId,
    })
    if (screen._id !== screenId || screen._rev !== expectedRevision) {
      throw new Error("The screen changed. Inspect it again before editing.")
    }

    const fields = formFields.parse(form.fields)
    const names = new Set(
      fields.map(field => (typeof field === "string" ? field : field.name))
    )
    for (const patch of patches) {
      if (patch.componentId !== form._id) {
        throw new Error(
          "The target form component was not found on the screen."
        )
      }
      if (!Object.hasOwn(table.schema, patch.columnName)) {
        throw new Error(
          `Column "${patch.columnName}" does not exist on the form's table.`
        )
      }
      if (names.has(patch.columnName)) {
        throw new Error(
          `Column "${patch.columnName}" already has a form field.`
        )
      }
      names.add(patch.columnName)
      fields.push({ name: patch.columnName, active: true })
    }
    form.fields = fields
    const saved = await sdk.screens.update(screen)
    return describe({ app, screen: saved, table, form })
  })
