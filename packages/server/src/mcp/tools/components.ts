import { randomUUID } from "node:crypto"
import { z } from "zod"
import type { Component, ComponentDefinition } from "@budibase/types"
import { getBundledComponentLibraryManifest } from "../../utilities/fileSystem"
import { resourceIdSchema, resourceNameSchema } from "../schemas"
import { McpToolError } from "../toolError"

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
  key: resourceIdSchema,
  parentKey: resourceIdSchema.optional(),
  type: z.string().regex(/^@budibase\/standard-components\/[\w-]+$/),
  name: resourceNameSchema,
  settings: componentSettings,
})

const library = "@budibase/standard-components"

interface CatalogDefinition extends ComponentDefinition {
  description?: string
}

export const getComponentDefinitions = () => {
  const manifest: Record<string, CatalogDefinition> =
    getBundledComponentLibraryManifest()
  const definitions = new Map<string, CatalogDefinition>()
  for (const [key, definition] of Object.entries(manifest)) {
    if (typeof definition?.name === "string") {
      definitions.set(`${library}/${key}`, definition)
    }
  }
  const definitionFor = (type: string) => {
    const definition = definitions.get(type)
    if (!definition) {
      throw new McpToolError(
        `Unknown standard component "${type}". Call get_component_catalog without types to list component IDs.`
      )
    }
    return definition
  }
  return { definitions, definitionFor }
}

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
    key: "form",
    type: `${library}/formblock`,
    name: "Create record",
    settings: {
      dataSource: tableBinding,
      actionType: "Create",
      fields: [{ name: "<columnName>", active: true }],
    },
  },
  [`${library}/gridblock`]: {
    key: "grid",
    type: `${library}/gridblock`,
    name: "Records",
    settings: {
      table: tableBinding,
      allowAddRows: false,
      allowEditRows: true,
      allowDeleteRows: false,
      allowRowSelection: false,
    },
  },
  [`${library}/textv2`]: {
    key: "heading",
    type: `${library}/textv2`,
    name: "Heading",
    settings: { text: "## <heading>" },
  },
  [`${library}/link`]: {
    key: "link",
    type: `${library}/link`,
    name: "Link",
    settings: { text: "Open screen", url: "<route>" },
  },
}

export const getComponentCatalog = async ({
  types,
}: z.infer<typeof componentCatalogInput>) => {
  const { definitions, definitionFor } = getComponentDefinitions()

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
      "Examples are entries for create_screen.components. Replace placeholders with your content, screen route, or native table ID and exact column names from get_table. For table bindings use the same ID for tableId and resourceId.",
    components: types.map(type => {
      return {
        ...definitionFor(type),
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
