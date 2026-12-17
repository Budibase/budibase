import { z } from "zod"
import {
  findIllegalChild,
  getSettingsDefinition,
  missingComponentAncestors,
  missingRequiredSettings,
} from "@budibase/shared-core"
import type { Component, ComponentSetting, Table } from "@budibase/types"
import { resourceIdSchema } from "./schemas"
import { McpToolError } from "./toolError"
import { getComponentDefinitions } from "./tools/components"
import type { BuilderTables } from "../sdk/workspace/tables/builder"

interface ManifestSetting extends ComponentSetting {
  options?: (string | { value: string | number | boolean })[]
}

const tableBinding = z.object({
  type: z.literal("table"),
  tableId: resourceIdSchema,
  resourceId: resourceIdSchema,
})
const fields = z.array(
  z.looseObject({ name: z.string().min(1), active: z.boolean() })
)

const fieldNames = z.array(resourceIdSchema).min(1)
const actions = z.array(z.looseObject({}))

const validSetting = ({
  setting,
  value,
}: {
  setting: ManifestSetting
  value: unknown
}) => {
  const binding =
    typeof value === "string" && value.includes("{{") && value.includes("}}")
  if (setting.type.startsWith("field/")) {
    return typeof value === "string" && !!value.trim()
  }
  switch (setting.type) {
    case "boolean":
    case "number":
      return binding || typeof value === setting.type
    case "dataProvider":
    case "dataSource/filterable":
    case "field":
    case "role":
      return typeof value === "string" && !!value.trim()
    case "multifield":
      return binding || fieldNames.safeParse(value).success
    case "text":
    case "text/multiline":
    case "plainText":
    case "color":
    case "phosphorIcon":
    case "url":
      return typeof value === "string" || value === setting.defaultValue
    case "radio":
    case "select":
      return (
        binding ||
        (setting.options?.length
          ? setting.options.some(
              option =>
                (typeof option === "object" ? option.value : option) === value
            )
          : typeof value === "string")
      )
    case "event":
    case "buttonConfiguration":
      return actions.safeParse(value).success
    case "table":
    case "dataSource":
    case "fieldConfiguration":
      // Validated against the bound table below.
      return true
    default:
      return false
  }
}

export const createComponentValidator = (getTable: BuilderTables["get"]) => {
  const { definitionFor } = getComponentDefinitions()
  const tables = new Map<string, Table>()

  const validateTree = (root: Component) => {
    const invalid = findIllegalChild({ root, definitionFor })
    if (invalid)
      throw new McpToolError(
        `This screen cannot contain "${invalid}" at that position.`
      )
  }

  const validateSettings = async ({
    component,
    settings,
    creating = false,
    ancestors = [],
  }: {
    component: Component
    creating?: boolean
    ancestors?: Component[]
    settings: Record<string, unknown>
  }) => {
    const definition = definitionFor(component._component)
    const declared = getSettingsDefinition(definition)
    if (creating) {
      const parent = ancestors.at(-1)
      if (parent && !definitionFor(parent._component).hasChildren) {
        throw new McpToolError(
          `"${parent._component}" cannot contain "${component._component}".`
        )
      }
      const [required] = missingComponentAncestors({
        definition,
        ancestors: ancestors.map(a => a._component),
      })
      if (required)
        throw new McpToolError(
          `"${component._component}" requires a "${required}" ancestor.`
        )
      const missing = missingRequiredSettings({
        component,
        settings: declared,
      }).find(setting => setting.defaultValue === undefined)
      if (missing)
        throw new McpToolError(
          `Missing required setting "${missing.key}" for "${component._component}".`
        )
    }
    const source = declared.find(
      setting => setting.type === "table" || setting.type === "dataSource"
    )
    const fieldSetting = declared.find(
      setting => setting.type === "fieldConfiguration"
    )
    for (const [key, value] of Object.entries(settings)) {
      const matches = declared.filter(setting => setting.key === key)
      if (!matches.some(setting => validSetting({ setting, value }))) {
        throw new McpToolError(
          `Invalid setting "${key}" for "${component._component}". Check get_component_catalog for valid settings and values.`
        )
      }
    }

    const changingFields =
      fieldSetting && Object.hasOwn(settings, fieldSetting.key)
    if (
      changingFields &&
      !fields.safeParse(settings[fieldSetting.key]).success
    ) {
      throw new McpToolError(
        `"${fieldSetting.key}" must be an array of { name, active } objects.`
      )
    }
    if (!source || (!Object.hasOwn(settings, source.key) && !changingFields)) {
      return
    }

    const binding = tableBinding.safeParse(component[source.key])
    if (!binding.success || binding.data.tableId !== binding.data.resourceId) {
      throw new McpToolError(
        `"${source.key}" requires a native table binding with matching tableId and resourceId.`
      )
    }
    const { tableId } = binding.data
    const table = tables.get(tableId) ?? (await getTable(tableId))
    tables.set(tableId, table)
    if (!fieldSetting) return
    // Existing Builder screens can still store field names as strings.
    for (const field of component[fieldSetting.key] ?? []) {
      const name = typeof field === "string" ? field : field.name
      if (!Object.hasOwn(table.schema, name)) {
        throw new McpToolError(
          `Column "${name}" does not exist on the component's table.`
        )
      }
    }
  }
  return { validateTree, validateSettings }
}
