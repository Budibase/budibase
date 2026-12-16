import { derived } from "svelte/store"
import { tables } from "./tables"
import { selectedScreen } from "./screens"
import { viewsV2 } from "./viewsV2"
import {
  UIDatasourceType,
  Component,
  UIComponentError,
  ComponentDefinition,
  Screen,
} from "@budibase/types"
import { queries } from "./queries"
import { views } from "./views"
import { findAllComponents } from "@/helpers/components"
import { bindings } from "@/helpers"
import { getBindableProperties } from "@/dataBinding"
import { componentStore } from "./components"
import {
  getSettingsDefinition,
  missingComponentAncestors,
  missingRequiredSettings,
  utils,
  helpers,
} from "@budibase/shared-core"

const reduceBy = utils.toMap

const friendlyNameByType: Partial<Record<UIDatasourceType, string>> = {
  viewV2: "view",
}

const validationKeyByType: Record<UIDatasourceType, string | null> = {
  table: "tableId",
  view: "name",
  viewV2: "id",
  query: "_id",
  custom: null,
  link: "rowId",
  field: "value",
  jsonarray: "value",
}

export const screenComponentsList = derived(
  [selectedScreen],
  ([$selectedScreen]): Component[] => {
    if (!$selectedScreen) {
      return []
    }

    return findAllComponents($selectedScreen.props)
  }
)

export const screenComponentErrorList = derived(
  [selectedScreen, tables, views, viewsV2, queries, componentStore],
  ([
    $selectedScreen,
    $tables,
    $views,
    $viewsV2,
    $queries,
    $componentStore,
  ]): UIComponentError[] => {
    if (!$selectedScreen) {
      return []
    }
    const screen = $selectedScreen

    const datasources = {
      ...reduceBy("_id", $tables.list),
      ...reduceBy("name", $views.list),
      ...reduceBy("id", $viewsV2.list),
      ...reduceBy("_id", $queries.list),
    }

    const { components: definitions } = $componentStore

    const errors: UIComponentError[] = []

    function checkComponentErrors(component: Component, ancestors: string[]) {
      errors.push(...getMissingPlugin(component, definitions))
      errors.push(...getMissingAncestors(component, definitions, ancestors))
      errors.push(
        ...getInvalidDatasources(screen, component, datasources, definitions)
      )
      errors.push(...getMissingRequiredSettings(component, definitions))

      for (const child of component._children || []) {
        checkComponentErrors(child, [...ancestors, component._component])
      }
    }

    checkComponentErrors($selectedScreen?.props, [])

    return errors
  }
)

const PluginPrefix = "plugin/"
function getMissingPlugin(
  component: Component,
  definitions: Record<string, ComponentDefinition>
): UIComponentError[] {
  const type = component._component
  if (!type.startsWith(PluginPrefix) || definitions[type]) {
    return []
  }
  const pluginName = type.slice(PluginPrefix.length)
  return [
    {
      componentId: component._id!,
      message: `The <mark>${helpers.escapeHtml(pluginName)}</mark> plugin isn't installed`,
      errorType: "missing-plugin",
    },
  ]
}

function getInvalidDatasources(
  screen: Screen,
  component: Component,
  datasources: Record<string, any>,
  definitions: Record<string, ComponentDefinition>
) {
  const result: UIComponentError[] = []

  const datasourceTypes = ["table", "dataSource"]

  const possibleSettings = definitions[component._component]?.settings?.filter(
    s => datasourceTypes.includes(s.type)
  )
  if (possibleSettings) {
    for (const setting of possibleSettings) {
      const componentSettings = component[setting.key]
      if (!componentSettings) {
        continue
      }

      const { label } = componentSettings
      const type = componentSettings.type as UIDatasourceType

      const validationKey = validationKeyByType[type]
      if (!validationKey) {
        continue
      }

      const componentBindings = getBindableProperties(screen, component._id)

      const componentDatasources = {
        ...reduceBy("rowId", bindings.extractRelationships(componentBindings)),
        ...reduceBy("value", bindings.extractFields(componentBindings)),
        ...reduceBy(
          "value",
          bindings.extractJSONArrayFields(componentBindings)
        ),
      }

      const resourceId = componentSettings[validationKey]
      if (!{ ...datasources, ...componentDatasources }[resourceId]) {
        const friendlyTypeName = friendlyNameByType[type] ?? type
        result.push({
          componentId: component._id!,
          key: setting.key,
          label: setting.label || setting.key,
          message: `The ${friendlyTypeName} named "${helpers.escapeHtml(label)}" could not be found`,

          errorType: "setting",
          cause: "invalid",
        })
      }
    }
  }

  return result
}

function getMissingRequiredSettings(
  component: Component,
  definitions: Record<string, ComponentDefinition>
) {
  const settings = getSettingsDefinition(definitions[component._component])
  return missingRequiredSettings({ component, settings }).map<UIComponentError>(
    s => ({
      componentId: component._id!,
      key: s.key,
      label: s.label || s.key,
      message: `Add the <mark>${helpers.escapeHtml(s.label)}</mark> setting to start using your component`,
      errorType: "setting",
      cause: "missing",
    })
  )
}

const BudibasePrefix = "@budibase/standard-components/"
function getMissingAncestors(
  component: Component,
  definitions: Record<string, ComponentDefinition>,
  ancestors: string[]
): UIComponentError[] {
  const definition = definitions[component._component]
  const result: UIComponentError[] = []
  const missingAncestors = missingComponentAncestors({ definition, ancestors })

  if (missingAncestors.length) {
    const pluralise = (name: string) => {
      return name.endsWith("s") ? `${name}'` : `${name}s`
    }

    result.push(
      ...missingAncestors.map<UIComponentError>(ancestor => {
        const ancestorDefinition = definitions[`${BudibasePrefix}${ancestor}`]
        return {
          componentId: component._id!,
          message: `${helpers.escapeHtml(pluralise(definition.name))} need to be inside a
<mark>${helpers.escapeHtml(ancestorDefinition.name)}</mark>`,
          errorType: "ancestor-setting",
          ancestor: {
            name: ancestorDefinition.name,
            fullType: `${BudibasePrefix}${ancestor}`,
          },
        }
      })
    )
  }

  return result
}

export const screenComponentErrors = derived(
  [screenComponentErrorList],
  ([$list]): Record<string, UIComponentError[]> => {
    return $list.reduce<Record<string, UIComponentError[]>>((obj, error) => {
      obj[error.componentId] ??= []
      obj[error.componentId].push(error)
      return obj
    }, {})
  }
)
