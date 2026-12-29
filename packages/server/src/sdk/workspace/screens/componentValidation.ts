import { z } from "zod"
import {
  findIllegalChild,
  getSettingsDefinition,
  missingComponentAncestors,
  missingRequiredSettings,
} from "@budibase/shared-core"
import { findHBSBlocks } from "@budibase/string-templates"
import type {
  Component,
  ComponentDefinition,
  ComponentSetting,
  DependsOnComponentSetting,
  Table,
} from "@budibase/types"
import { ComponentValidationError, getComponentDefinitions } from "./components"

interface ManifestSetting extends ComponentSetting {
  options?: (string | { value: string | number | boolean })[]
}

const resourceIdSchema = z.string().min(1)
const tableBinding = z.object({
  type: z.literal("table"),
  tableId: resourceIdSchema,
  resourceId: resourceIdSchema,
})
const fields = z.array(
  z
    .looseObject({
      field: z.string().min(1).optional(),
      name: z.string().min(1).optional(),
      active: z.boolean(),
    })
    .refine(({ field, name }) => !!(field || name))
)

const fieldNames = z.array(resourceIdSchema).min(1)

const dependencyKey = (condition?: DependsOnComponentSetting) =>
  typeof condition === "string" ? condition : condition?.setting

const isSource = (setting: ComponentSetting) =>
  setting.type === "table" || setting.type === "dataSource"

const isBinding = (value: unknown) =>
  typeof value === "string" && findHBSBlocks(value).length > 0

type Check = (input: { setting: ManifestSetting; value: unknown }) => boolean

const text: Check = ({ setting, value }) =>
  typeof value === "string" || value === setting.defaultValue
const reference: Check = ({ value }) =>
  typeof value === "string" && !!value.trim()
const choice: Check = ({ setting: { options }, value }) => {
  if (isBinding(value)) return true
  if (!options?.length) return typeof value === "string"
  return options.some(
    option => (typeof option === "object" ? option.value : option) === value
  )
}

// Discovery and validation use the same subset of standard component settings.
const checks: Record<string, Check> = {
  text,
  "text/multiline": text,
  plainText: text,
  color: text,
  phosphorIcon: text,
  url: text,
  dataProvider: reference,
  "dataSource/filterable": reference,
  field: reference,
  role: reference,
  select: choice,
  radio: choice,
  boolean: ({ value }) => typeof value === "boolean" || isBinding(value),
  number: ({ value }) => typeof value === "number" || isBinding(value),
  multifield: ({ value }) =>
    isBinding(value) || fieldNames.safeParse(value).success,
}

const checkFor = (type: string) =>
  type.startsWith("field/") ? reference : checks[type]

export const supportedSettings = (definition: ComponentDefinition) => {
  const settings = getSettingsDefinition(definition)
  const hasSource = settings.some(isSource)
  return settings.filter(
    setting =>
      isSource(setting) ||
      (setting.type === "fieldConfiguration" && hasSource) ||
      checkFor(setting.type)
  )
}

export const createComponentValidator = ({
  getTable,
}: {
  getTable: (id: string) => Promise<Table>
}) => {
  const { definitionFor } = getComponentDefinitions()
  const tables = new Map<string, Table>()

  const validateTree = (root: Component) => {
    const invalid = findIllegalChild({ root, definitionFor })
    if (invalid)
      throw new ComponentValidationError(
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
    const declared = supportedSettings(definition)
    if (creating) {
      const parent = ancestors.at(-1)
      if (parent && !definitionFor(parent._component).hasChildren) {
        throw new ComponentValidationError(
          `"${parent._component}" cannot contain "${component._component}".`
        )
      }
      const [required] = missingComponentAncestors({
        definition,
        ancestors: ancestors.map(a => a._component),
      })
      if (required)
        throw new ComponentValidationError(
          `"${component._component}" requires a "${required}" ancestor.`
        )
    }

    // Only recheck requirements affected by the patch on existing screens.
    const touched = (key?: string) => !!key && Object.hasOwn(settings, key)
    const missing = missingRequiredSettings({
      component,
      settings: declared,
    }).find(
      setting =>
        (setting.defaultValue === undefined || touched(setting.key)) &&
        (creating ||
          touched(setting.key) ||
          touched(dependencyKey(setting.dependsOn)) ||
          touched(dependencyKey(setting.sectionDependsOn)))
    )
    if (missing) {
      throw new ComponentValidationError(
        `Missing required setting "${missing.key}" for "${component._component}".`
      )
    }
    const source = declared.find(isSource)
    const fieldSetting = declared.find(
      setting => setting.type === "fieldConfiguration"
    )
    for (const [key, value] of Object.entries(settings)) {
      if (key === source?.key || key === fieldSetting?.key) continue
      if (
        !declared.some(
          setting =>
            setting.key === key && checkFor(setting.type)?.({ setting, value })
        )
      ) {
        throw new ComponentValidationError(
          `Invalid setting "${key}" for "${component._component}".`
        )
      }
    }

    const changingFields = fieldSetting && touched(fieldSetting.key)
    if (
      changingFields &&
      !fields.safeParse(settings[fieldSetting.key]).success
    ) {
      throw new ComponentValidationError(
        `"${fieldSetting.key}" must be an array of { field, active } or { name, active } objects.`
      )
    }
    if (!source || (!touched(source.key) && !changingFields)) {
      return
    }

    const binding = tableBinding.safeParse(component[source.key])
    if (!binding.success || binding.data.tableId !== binding.data.resourceId) {
      throw new ComponentValidationError(
        `"${source.key}" requires a native table binding with matching tableId and resourceId.`
      )
    }
    const { tableId } = binding.data
    const table = tables.get(tableId) ?? (await getTable(tableId))
    tables.set(tableId, table)
    if (!fieldSetting) return
    // Existing Builder screens can still store field names as strings.
    for (const field of component[fieldSetting.key] ?? []) {
      const name = typeof field === "string" ? field : field.field || field.name
      if (!Object.hasOwn(table.schema, name)) {
        throw new ComponentValidationError(
          `Column "${name}" does not exist on the component's table.`
        )
      }
    }
  }
  return { validateTree, validateSettings }
}
