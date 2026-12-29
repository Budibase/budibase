import { randomUUID } from "node:crypto"
import type { Component, ComponentDefinition } from "@budibase/types"
import { getBundledComponentLibraryManifest } from "../../../utilities/fileSystem"

export class ComponentValidationError extends Error {}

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
      throw new ComponentValidationError(
        `Unknown standard component "${type}".`
      )
    }
    return definition
  }
  return { definitions, definitionFor }
}

export const newComponent = ({
  type,
  name,
  settings,
}: {
  type: string
  name: string
  settings: Record<string, unknown>
}): Component => ({
  ...settings,
  _id: randomUUID(),
  _component: type,
  _instanceName: name,
  _styles: { normal: {}, hover: {}, active: {}, selected: {} },
  _children: [],
})
