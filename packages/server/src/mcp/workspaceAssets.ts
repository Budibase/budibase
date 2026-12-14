import { context } from "@budibase/backend-core"
import { FieldType, InternalTable } from "@budibase/types"
import type { Component, Screen, Table } from "@budibase/types"
import { z } from "zod"
import sdk from "../sdk"
import { projectAssignmentResult } from "../utilities/projects"

const id = z.string().min(1)
export const appInput = z.strictObject({ appId: id })
export const screenInput = z.strictObject({ screenId: id })
export const tableInput = z.strictObject({ tableId: id })

const columnName = z
  .string()
  .trim()
  .min(1)
  .refine(
    name => !name.startsWith("_") && !Object.hasOwn(Object.prototype, name),
    "Reserved column name"
  )
const columnType = z.enum([
  FieldType.STRING,
  FieldType.NUMBER,
  FieldType.BOOLEAN,
])
export const updateTableInput = tableInput.extend({
  expectedRevision: id,
  patches: z
    .array(
      z.discriminatedUnion("op", [
        z.strictObject({
          op: z.literal("add_column"),
          name: columnName,
          type: columnType,
          required: z.literal(false),
        }),
        z.strictObject({ op: z.literal("remove_column"), name: columnName }),
      ])
    )
    .min(1)
    .max(12),
})

export const updateScreenInput = screenInput.extend({
  expectedRevision: id,
  patches: z
    .array(
      z.strictObject({
        op: z.literal("update_component"),
        componentId: id,
        settings: z.record(
          z
            .string()
            .regex(/^[A-Za-z][A-Za-z0-9_]*$/)
            .refine(
              key => !Object.hasOwn(Object.prototype, key),
              "Reserved component setting"
            ),
          z.json()
        ),
      })
    )
    .min(1)
    .max(12),
})

const screens = () =>
  sdk.screens.fetch(undefined, { repairMissingWorkspaceAppId: false })

function* components(component: Component): Generator<Component> {
  yield component
  for (const child of component._children ?? []) {
    yield* components(child)
  }
}

const formComponent = "@budibase/standard-components/formblock"
const formFields = z.array(
  z.union([z.string(), z.looseObject({ name: z.string() })])
)
const nativeTableBinding = z.object({
  type: z.literal("table"),
  tableId: id,
  resourceId: id,
})
const bindingName = (field: z.infer<typeof formFields>[number]) =>
  typeof field === "string" ? field : field.name

const screenSummary = (screen: Screen) => ({
  screenId: screen._id,
  screenRevision: screen._rev,
  appId: screen.workspaceAppId,
  name: screen.name,
  route: screen.routing.route,
  builderPath: `/builder/workspace/${context.getWorkspaceId()}/design/${screen.workspaceAppId}/${screen._id}`,
})

const tableSummary = (table: Table) => ({
  tableId: table._id,
  tableRevision: table._rev,
  name: table.name,
})

const describeTable = (table: Table) => ({
  ...tableSummary(table),
  schema: table.schema,
})

const describeScreen = (screen: Screen) => ({
  ...screenSummary(screen),
  components: screen.props,
})

const nativeTables = async () =>
  (await sdk.tables.getAllInternalTables()).filter(
    table => table._id !== InternalTable.USER_METADATA
  )

const findScreen = async ({ screenId }: z.infer<typeof screenInput>) => {
  const screen = (await screens()).find(screen => screen._id === screenId)
  if (!screen) {
    throw new Error("Screen not found in the configured workspace.")
  }
  return screen
}

const findTable = async ({ tableId }: z.infer<typeof tableInput>) => {
  const table = (await nativeTables()).find(table => table._id === tableId)
  if (!table) {
    throw new Error("Native table not found in the configured workspace.")
  }
  return table
}

export const inspectWorkspace = async () => {
  const [apps, workspaceScreens, tables] = await Promise.all([
    sdk.workspaceApps.fetch(),
    screens(),
    nativeTables(),
  ])
  return {
    apps: apps.map(app => ({ appId: app._id, name: app.name })),
    screens: workspaceScreens.map(screenSummary),
    tables: tables.map(tableSummary),
  }
}

export const getAppStructure = async ({ appId }: z.infer<typeof appInput>) => {
  const app = (await sdk.workspaceApps.fetch()).find(app => app._id === appId)
  if (!app) {
    throw new Error("App not found in the configured workspace.")
  }
  return {
    appId: app._id,
    name: app.name,
    screens: (await screens())
      .filter(screen => screen.workspaceAppId === appId)
      .map(screenSummary),
  }
}

export const getScreen = async (input: z.infer<typeof screenInput>) =>
  describeScreen(await findScreen(input))

export const getTable = async (input: z.infer<typeof tableInput>) =>
  describeTable(await findTable(input))

const checkColumnBindings = async ({
  tableId,
  names,
}: {
  tableId: string
  names: string[]
}) => {
  for (const screen of await screens()) {
    for (const component of components(screen.props)) {
      if (component._component !== formComponent) continue
      const binding = nativeTableBinding.safeParse(component.dataSource)
      if (!binding.success || binding.data.tableId !== tableId) continue
      const fields = formFields.optional().parse(component.fields)
      const bound = fields?.map(bindingName).find(name => names.includes(name))
      if (bound) {
        throw new Error(
          `Remove the field binding for "${bound}" from screen "${screen._id}" before dropping its column.`
        )
      }
    }
  }
}

export const updateTable = async ({
  tableId,
  expectedRevision,
  patches,
}: z.infer<typeof updateTableInput>) =>
  sdk.projects.doWithProjectAssignmentsLock(async () => {
    const table = await findTable({ tableId })
    if (table._rev !== expectedRevision) {
      throw new Error("The table changed. Inspect it again before editing.")
    }

    const names = new Set<string>()
    const removedColumns: string[] = []
    for (const patch of patches) {
      const key = patch.name.toLowerCase()
      if (names.has(key)) {
        throw new Error(`Column "${patch.name}" has more than one patch.`)
      }
      names.add(key)
      if (patch.op === "add_column") {
        if (
          Object.keys(table.schema).some(name => name.toLowerCase() === key)
        ) {
          throw new Error(`Column "${patch.name}" already exists.`)
        }
        table.schema[patch.name] = {
          name: patch.name,
          type: patch.type,
          constraints: { type: patch.type, presence: false },
        }
        continue
      }

      const existing = table.schema[patch.name]
      if (
        !Object.hasOwn(table.schema, patch.name) ||
        !columnType.safeParse(existing.type).success ||
        existing.autocolumn ||
        existing.constraints?.presence ||
        table.primaryDisplay === patch.name ||
        table.primary?.includes(patch.name)
      ) {
        throw new Error(
          `Column "${patch.name}" is not a removable optional text, number, or boolean column.`
        )
      }
      removedColumns.push(patch.name)
      delete table.schema[patch.name]
    }

    if (removedColumns.length) {
      await checkColumnBindings({ tableId, names: removedColumns })
    }

    await sdk.tables.update(table)
    return describeTable(await sdk.tables.getTable(tableId))
  })

const validateComponentSettings = async (component: Component) => {
  if (component._component !== formComponent) return
  const fields = formFields.optional().parse(component.fields)
  const binding = nativeTableBinding.safeParse(component.dataSource)
  if (!binding.success) return
  if (binding.data.tableId !== binding.data.resourceId) {
    throw new Error("The component's table binding is inconsistent.")
  }
  const table = await findTable({ tableId: binding.data.tableId })
  for (const field of fields ?? []) {
    const name = bindingName(field)
    if (!Object.hasOwn(table.schema, name)) {
      throw new Error(
        `Column "${name}" does not exist on the component's table.`
      )
    }
  }
}

export const updateScreen = async ({
  screenId,
  expectedRevision,
  patches,
}: z.infer<typeof updateScreenInput>) =>
  sdk.projects.doWithProjectAssignmentsLock(async () => {
    const screen = await findScreen({ screenId })
    if (screen._rev !== expectedRevision) {
      throw new Error("The screen changed. Inspect it again before editing.")
    }
    const app = (await sdk.workspaceApps.fetch()).find(
      app => app._id === screen.workspaceAppId
    )
    if (!app?._id) {
      throw new Error(
        "The screen's app was not found in the configured workspace."
      )
    }

    const previousResource = structuredClone(screen)
    const byId = new Map(
      [...components(screen.props)].map(component => [component._id, component])
    )
    const changed = new Set<Component>()
    for (const patch of patches) {
      const component = byId.get(patch.componentId)
      if (!component) {
        throw new Error(
          `Component "${patch.componentId}" not found on the screen.`
        )
      }
      Object.assign(component, patch.settings)
      if ("dataSource" in patch.settings || "fields" in patch.settings) {
        changed.add(component)
      }
    }
    for (const component of changed) {
      await validateComponentSettings(component)
    }

    const savedResource = await sdk.screens.update(screen)
    await projectAssignmentResult(
      sdk.projects.propagateProjectDependencyChanges({
        rootResourceId: app._id,
        currentProjectIds: app.projectIds,
        previousProjectIds: app.projectIds,
        previousResource,
        savedResource,
      })
    )
    return describeScreen(savedResource)
  })
