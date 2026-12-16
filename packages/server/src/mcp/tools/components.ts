import { randomUUID } from "node:crypto"
import { z } from "zod"
import type { Component } from "@budibase/types"
import { getBundledComponentLibraryManifest } from "../../utilities/fileSystem"
import { McpToolError } from "../toolError"
import { assetName, findTable, id, screens } from "./workspace"

export const componentSettings = z.record(
  z
    .string()
    .regex(/^[A-Za-z][A-Za-z0-9_]*$/)
    .refine(
      key => !Object.hasOwn(Object.prototype, key),
      "Reserved component setting"
    ),
  z.json()
)

export const componentInput = z.strictObject({
  key: id,
  parentKey: id.optional(),
  type: z.string().regex(/^@budibase\/standard-components\/[\w-]+$/),
  name: assetName,
  settings: componentSettings,
})

const library = "@budibase/standard-components"
const componentDefinition = z.looseObject({
  name: z.string(),
  description: z.string().optional(),
})

export const componentCatalogInput = z.strictObject({
  types: z.array(z.string().min(1)).min(1).max(12).optional(),
})

const tableBinding = {
  type: "table",
  tableId: "<tableId>",
  resourceId: "<tableId>",
}

type ScreenComponent = z.infer<typeof componentInput>

const examples: Partial<Record<string, ScreenComponent>> = {
  [`${library}/formblock`]: {
    key: "request-form",
    type: `${library}/formblock`,
    name: "Request form",
    settings: {
      dataSource: tableBinding,
      actionType: "Create",
      title: "Submit a request",
      description: "Tell us what you need and where we can follow up.",
      fields: [
        { name: "Title", active: true },
        { name: "Description", active: true },
        { name: "Requester email", active: true },
        { name: "Reviewed", active: false },
      ],
      buttonPosition: "bottom",
      showSaveButton: true,
      saveButtonLabel: "Submit request",
      showDeleteButton: false,
    },
  },
  [`${library}/gridblock`]: {
    key: "requests-grid",
    type: `${library}/gridblock`,
    name: "Requests grid",
    settings: {
      table: tableBinding,
      allowAddRows: false,
      allowEditRows: true,
      allowDeleteRows: false,
      allowRowSelection: false,
    },
  },
  [`${library}/textv2`]: {
    key: "review-heading",
    type: `${library}/textv2`,
    name: "Review queue heading",
    settings: {
      text: "## Review queue\nOpen a request and update **Reviewed** when you’ve finished reviewing it.",
    },
  },
  [`${library}/link`]: {
    key: "review-link",
    type: `${library}/link`,
    name: "Review queue link",
    settings: { text: "Open review queue", url: "/review" },
  },
}

export const getComponentCatalog = async ({
  types,
}: z.infer<typeof componentCatalogInput>) => {
  const manifest: Record<string, object> = getBundledComponentLibraryManifest()
  const definitions = new Map<string, z.infer<typeof componentDefinition>>()
  for (const [key, value] of Object.entries(manifest)) {
    const definition = componentDefinition.safeParse(value)
    if (definition.success) {
      definitions.set(`${library}/${key}`, definition.data)
    }
  }

  if (!types) {
    return {
      components: Array.from(definitions, ([type, { name, description }]) => ({
        type,
        name,
        description,
        hasExample: Object.hasOwn(examples, type),
      })),
    }
  }

  return {
    exampleInstructions:
      "Examples are entries for create_screen.components. Replace both <tableId> placeholders with the tableId returned by create_table, use exact column names in fields, and set link URLs to a screen route in the same app.",
    components: types.map(type => {
      const definition = definitions.get(type)
      if (!definition) {
        throw new McpToolError(
          `Unknown standard component "${type}". Call get_component_catalog without types to list component IDs.`
        )
      }
      return {
        ...definition,
        type,
        example: examples[type],
      }
    }),
  }
}

export function* walkComponents(component: Component): Generator<Component> {
  yield component
  for (const child of component._children ?? []) {
    yield* walkComponents(child)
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

export const newComponent = ({
  type,
  name,
  settings,
}: {
  type: string
  name: string
  settings: z.infer<typeof componentSettings>
}): Component => ({
  ...settings,
  _id: randomUUID(),
  _component: type,
  _instanceName: name,
  _styles: { normal: {}, hover: {}, active: {}, selected: {} },
  _children: [],
})

export const checkColumnBindings = async ({
  tableId,
  names,
}: {
  tableId: string
  names: string[]
}) => {
  for (const screen of await screens()) {
    for (const component of walkComponents(screen.props)) {
      if (component._component !== formComponent) continue
      const binding = nativeTableBinding.safeParse(component.dataSource)
      if (!binding.success || binding.data.tableId !== tableId) continue
      const fields = formFields.optional().parse(component.fields)
      const bound = fields?.map(bindingName).find(name => names.includes(name))
      if (bound) {
        throw new McpToolError(
          `Remove the field binding for "${bound}" from screen "${screen._id}" before dropping its column.`
        )
      }
    }
  }
}

export const validateComponentSettings = async (component: Component) => {
  if (component._component !== formComponent) return
  const fields = formFields.optional().parse(component.fields)
  const binding = nativeTableBinding.safeParse(component.dataSource)
  if (!binding.success) return
  if (binding.data.tableId !== binding.data.resourceId) {
    throw new McpToolError("The component's table binding is inconsistent.")
  }
  const table = await findTable(binding.data.tableId)
  for (const field of fields ?? []) {
    const name = bindingName(field)
    if (!Object.hasOwn(table.schema, name)) {
      throw new McpToolError(
        `Column "${name}" does not exist on the component's table.`
      )
    }
  }
}
