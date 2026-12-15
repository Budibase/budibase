import { z } from "zod"
import { getBundledComponentLibraryManifest } from "../utilities/fileSystem"
import { McpToolError } from "./toolError"
import type { createScreenInput } from "./workspaceAssets"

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

type ScreenComponent = z.infer<typeof createScreenInput>["components"][number]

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
