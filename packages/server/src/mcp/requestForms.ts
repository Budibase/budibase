import { randomUUID } from "node:crypto"
import { context, events, roles } from "@budibase/backend-core"
import {
  FieldType,
  INTERNAL_TABLE_SOURCE_ID,
  TableSourceType,
} from "@budibase/types"
import type {
  Component,
  Screen,
  Table,
  TableSchema,
  WorkspaceApp,
} from "@budibase/types"
import { z } from "zod"
import { defaultAppNavigator } from "../constants/definitions"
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
const field = z.object({ name: fieldName, required: z.boolean() })
export const createInput = z.object({
  name: fieldName,
  fields: z.array(field).min(1).max(12),
})
export const appInput = z.object({ appId: z.string().min(1) })
export const editInput = appInput.extend({
  fieldName,
  screenRevision: z.string().min(1),
})

const column = ({
  name,
  required,
}: z.infer<typeof field>): TableSchema[string] => ({
  name,
  type: FieldType.STRING,
  constraints: { type: "string", presence: required },
})

const component = (name: string, type: string): Component => ({
  _id: randomUUID(),
  _instanceName: name,
  _component: type,
  _styles: { normal: {}, hover: {}, active: {}, selected: {} },
  _children: [],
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
}: {
  app: WorkspaceApp
  screen: Screen
  table: Table
}) => ({
  name: app.name,
  appId: app._id,
  screenId: screen._id,
  screenRevision: screen._rev,
  tableId: table._id,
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

export const createRequestApp = async ({
  name,
  fields,
}: z.infer<typeof createInput>) => {
  if (
    new Set(fields.map(field => field.name.toLowerCase())).size !==
    fields.length
  ) {
    throw new Error("Field names must be distinct.")
  }

  return sdk.projects.doWithProjectAssignmentsLock(async () => {
    const url = appPrefix + name.toLowerCase().replaceAll(" ", "-")
    const app =
      (await sdk.workspaceApps.fetch()).find(app => app.url === url) ??
      (await sdk.workspaceApps.create({
        name,
        url,
        navigation: defaultAppNavigator(name),
        isDefault: false,
        projectIds: await sdk.projects.resolveProjectIds(undefined),
      }))
    const existing = await findScreen(app)
    if (existing) {
      return getRequestApp({ appId: app._id! })
    }

    // The app ID makes the table name stable across retries after a screen-save failure.
    const tableName = `${name} requests (${app._id})`
    const table =
      (await sdk.tables.getAllInternalTables()).find(
        table => table.name === tableName
      ) ??
      (await sdk.tables.create({
        type: "table",
        name: tableName,
        sourceId: INTERNAL_TABLE_SOURCE_ID,
        sourceType: TableSourceType.INTERNAL,
        schema: Object.fromEntries(
          fields.map(field => [field.name, column(field)])
        ),
        primaryDisplay: fields[0].name,
        projectIds: app.projectIds,
      }))

    const form = {
      ...component("Request form", formComponent),
      actionType: "Create",
      title: name,
      showSaveButton: true,
      saveButtonLabel: "Submit request",
      buttonPosition: "bottom",
      dataSource: {
        type: "table",
        label: table.name,
        resourceId: table._id,
        tableId: table._id,
      },
      fields: fields.map(({ name }) => ({ name, active: true })),
    }
    const screen = await sdk.screens.create({
      workspaceAppId: app._id!,
      name: "Request form",
      width: "Large",
      showNavigation: false,
      routing: {
        route,
        roleId: roles.BUILTIN_ROLE_IDS.ADMIN,
        homeScreen: true,
      },
      props: {
        ...component("Request form", "@budibase/standard-components/container"),
        layout: "flex",
        direction: "column",
        size: "grow",
        gap: "M",
        _children: [form],
      },
    })
    await events.screen.created(screen)
    return describe({ app, screen, table })
  })
}

export const addFormField = async ({
  appId,
  fieldName: name,
  screenRevision,
}: z.infer<typeof editInput>) =>
  sdk.projects.doWithProjectAssignmentsLock(async () => {
    const { app, screen, form, table } = await load({ appId })
    if (screen._rev !== screenRevision) {
      throw new Error("The form changed. Inspect it again before editing.")
    }
    const configuredFields = z
      .array(z.union([z.string(), z.looseObject({ name: z.string() })]))
      .safeParse(form.fields)
    if (!configuredFields.success) {
      throw new Error("The form's field configuration is unsupported.")
    }

    const existing = Object.values(table.schema).find(
      field => field.name.toLowerCase() === name.toLowerCase()
    )
    if (
      existing &&
      (existing.name !== name ||
        existing.type !== FieldType.STRING ||
        existing.constraints?.presence)
    ) {
      throw new Error("A different column already uses that name.")
    }
    if (
      configuredFields.data.some(
        field => (typeof field === "string" ? field : field.name) === name
      )
    ) {
      return describe({ app, screen, table })
    }

    if (!existing) {
      table.schema[name] = column({ name, required: false })
      await sdk.tables.update(table)
    }
    form.fields = [...configuredFields.data, { name, active: true }]
    const savedScreen = await sdk.screens.update(screen)
    return describe({ app, screen: savedScreen, table })
  })
