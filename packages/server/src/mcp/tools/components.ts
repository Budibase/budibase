import { z } from "zod"
import sdk from "../../sdk"
import { resourceIdSchema, resourceNameSchema } from "../schemas"

export { walkComponents } from "@budibase/shared-core"
export { newComponent } from "../../sdk/workspace/screens"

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

export const componentCatalogInput = z.strictObject({
  types: z.array(z.string().min(1)).min(1).max(12).optional(),
})

export const getComponentCatalog = async ({
  types,
}: z.infer<typeof componentCatalogInput>) => {
  const { definitions, definitionFor } = sdk.screens.getComponentDefinitions()
  return {
    components: types
      ? types.map(type => {
          const { actions: _actions, ...definition } = definitionFor(type)
          return {
            ...definition,
            type,
            settings: sdk.screens.supportedSettings(definition),
          }
        })
      : Array.from(definitions, ([type, { name, description }]) => ({
          type,
          name,
          description,
        })),
  }
}
