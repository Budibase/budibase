import { z } from "zod"
import { getSettingsDefinition } from "@budibase/shared-core"
import type {
  Component,
  ComponentSetting,
  DependsOnComponentSetting,
  Table,
} from "@budibase/types"
import { resourceIdSchema } from "./schemas"
import { McpToolError } from "./toolError"
import { getComponentDefinitions } from "./tools/components"
import { findTable, nativeTables } from "./tools/workspace"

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

const componentName = (type: string) => type.slice(type.lastIndexOf("/") + 1)

export const createComponentValidator = () => {
  const { definitionFor } = getComponentDefinitions()
  let tables: Table[] | undefined

  const validateChild = ({
    ancestors,
    child,
  }: {
    ancestors: Component[]
    child: string
  }) => {
    const parent = ancestors.at(-1)!._component
    const definition = definitionFor(parent)
    const childName = componentName(child)
    if (
      !definition.hasChildren ||
      (definition.legalDirectChildren?.length &&
        !definition.legalDirectChildren.includes(childName))
    ) {
      throw new McpToolError(`"${parent}" cannot contain "${child}".`)
    }
    const names = ancestors.map(a => componentName(a._component))
    for (const required of definitionFor(child).requiredAncestors ?? []) {
      if (!names.includes(required)) {
        throw new McpToolError(`"${child}" requires a "${required}" ancestor.`)
      }
    }
    for (const { _component } of ancestors.toReversed()) {
      if (definitionFor(_component).illegalChildren?.includes(childName)) {
        throw new McpToolError(`"${_component}" cannot contain "${child}".`)
      }
      // Builder renders overlays at the top level.
      if (["sidepanel", "modal"].includes(componentName(_component))) break
    }
  }

  const validateSettings = async ({
    component,
    settings,
    creating = false,
  }: {
    component: Component
    creating?: boolean
    settings: Record<string, unknown>
  }) => {
    const definition = definitionFor(component._component)
    const declared = getSettingsDefinition(definition)
    if (creating) {
      const active = (condition?: DependsOnComponentSetting) => {
        if (!condition) return true
        return typeof condition === "string"
          ? !!component[condition]
          : component[condition.setting] === condition.value
      }
      for (const setting of declared) {
        if (
          setting.required &&
          active(setting.sectionDependsOn) &&
          active(setting.dependsOn) &&
          setting.defaultValue === undefined &&
          (settings[setting.key] == null || settings[setting.key] === "")
        ) {
          throw new McpToolError(
            `Missing required setting "${setting.key}" for "${component._component}".`
          )
        }
      }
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
    tables ??= await nativeTables()
    const table = findTable({ tableId: binding.data.tableId, tables })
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
  return { validateChild, validateSettings }
}
