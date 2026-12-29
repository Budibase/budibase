import type {
  Component,
  ComponentDefinition,
  ComponentSetting,
  DependsOnComponentSetting,
} from "@budibase/types"

/**
 * Gets the definition of this component's settings from the manifest
 */
export const getSettingsDefinition = (
  definition: ComponentDefinition
): ComponentSetting[] => {
  return (
    definition?.settings?.flatMap(setting =>
      setting.section
        ? (setting.settings ?? []).map(child => ({
            ...child,
            sectionDependsOn: setting.dependsOn,
          }))
        : [setting]
    ) ?? []
  )
}

export const isSettingActive = ({
  component,
  setting,
}: {
  component: Component
  setting: ComponentSetting
}) => {
  const active = (condition?: DependsOnComponentSetting) => {
    if (!condition) return true
    return typeof condition === "string"
      ? component[condition] != null
      : component[condition.setting] === condition.value
  }
  return active(setting.dependsOn) && active(setting.sectionDependsOn)
}

export const missingRequiredSettings = ({
  component,
  settings,
}: {
  component: Component
  settings: ComponentSetting[]
}) => {
  return settings.filter(
    setting =>
      setting.required &&
      (component[setting.key] == null || component[setting.key] === "") &&
      isSettingActive({ component, setting })
  )
}

const prefix = "@budibase/standard-components/"

export const missingComponentAncestors = ({
  definition,
  ancestors,
}: {
  definition: ComponentDefinition
  ancestors: string[]
}) => {
  // Plugin components can supply their own ancestors internally.
  if (ancestors.some(type => !type.startsWith(prefix))) return []
  return (
    definition?.requiredAncestors?.filter(
      name => !ancestors.includes(prefix + name)
    ) ?? []
  )
}

export const findIllegalChild = ({
  root,
  definitionFor,
}: {
  root: Component
  definitionFor: (type: string) => ComponentDefinition | null
}) => {
  const visit = (
    component: Component,
    inherited: string[] = []
  ): string | undefined => {
    if (!component._children?.length) return
    const type = component._component
    const definition = definitionFor(type)
    if (!definition) throw new Error(`Invalid definition ${type}`)

    // Overlays render at the top level, outside the parent's restrictions.
    const overlay = type === prefix + "modal" || type === prefix + "sidepanel"
    const illegal = [
      ...(overlay ? [] : inherited),
      ...(definition.illegalChildren ?? []).map(name => prefix + name),
    ]
    const allowed = definition.legalDirectChildren?.map(name => prefix + name)
    for (const child of component._children) {
      if (
        illegal.includes(child._component) ||
        (allowed?.length && !allowed.includes(child._component))
      ) {
        return child._component
      }
      const invalid = visit(child, illegal)
      if (invalid) return invalid
    }
  }
  return visit(root)
}

export function* walkComponents(component: Component): Generator<Component> {
  yield component
  for (const child of component._children ?? []) {
    yield* walkComponents(child)
  }
}

export const normalizeFieldConfiguration = (
  entry: string | { field?: string; name?: string; active?: boolean }
) => {
  if (typeof entry === "string") return { field: entry, active: true }
  return {
    ...entry,
    field: entry.field || entry.name,
    active: typeof entry.active === "boolean" ? entry.active : true,
  }
}
