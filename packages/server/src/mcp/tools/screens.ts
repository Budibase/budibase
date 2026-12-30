import { z } from "zod"
import { events, roles } from "@budibase/backend-core"
import {
  getDocumentType,
  sdk as sharedSdk,
  walkComponents,
} from "@budibase/shared-core"
import { DocumentType, type Component, type Screen } from "@budibase/types"
import sdk from "../../sdk"
import { projectAssignmentWarning } from "../projectAssignment"
import { getNativeTable } from "./tables"
import { resourceIdSchema, resourceNameSchema } from "../schemas"
import { McpToolError } from "../toolError"
import { componentInput, componentSettings } from "./components"
import { screenSummary } from "./workspace"

export const screenInput = z.strictObject({ screenId: resourceIdSchema })

export const createScreenInput = z.strictObject({
  appId: resourceIdSchema,
  name: resourceNameSchema,
  route: z.string().regex(/^\/(?:[\w:-]+(?:\/[\w:-]+)*)?$/),
  components: z.array(componentInput).max(100),
})

export const updateScreenInput = screenInput.extend({
  expectedRevision: resourceIdSchema,
  patches: z
    .array(
      z.strictObject({
        op: z.literal("update_component"),
        componentId: resourceIdSchema,
        settings: componentSettings,
      })
    )
    .min(1)
    .max(12),
})

const describeScreen = (screen: Screen) => ({
  ...screenSummary(screen),
  components: screen.props,
})

const findScreen = async ({ screenId }: z.infer<typeof screenInput>) => {
  const screen =
    getDocumentType(screenId) === DocumentType.SCREEN &&
    (await sdk.screens.get(screenId))
  if (!screen) {
    throw new McpToolError("Screen not found in the configured workspace.")
  }
  return screen
}

export const getScreen = async (input: z.infer<typeof screenInput>) =>
  describeScreen(await findScreen(input))

const findApp = async (appId: string) => {
  const app =
    getDocumentType(appId) === DocumentType.WORKSPACE_APP &&
    (await sdk.workspaceApps.get(appId))
  if (!app || !app._id) {
    throw new McpToolError("App not found in the configured workspace.")
  }
  return app
}

export const createScreen = async ({
  appId,
  name,
  route,
  components: definitions,
}: z.infer<typeof createScreenInput>) =>
  sdk.projects.doWithProjectAssignmentsLock(async () => {
    const app = await findApp(appId)
    const screens = await sdk.screens.fetch()
    const roleId = roles.BUILTIN_ROLE_IDS.BASIC
    if (
      sharedSdk.screens.routeExists({
        screens,
        workspaceAppId: appId,
        roleId,
        route,
      })
    ) {
      throw new McpToolError(
        `Screen route "${route}" already exists in this app.`
      )
    }

    const root = sdk.screens.newComponent({
      type: "@budibase/standard-components/container",
      name,
      settings: { layout: "flex", direction: "column", size: "grow", gap: "M" },
    })
    const validator = sdk.screens.createComponentValidator({
      getTable: getNativeTable,
    })
    const paths = new Map<string, Component[]>()
    for (const { key, parentKey, ...definition } of definitions) {
      if (paths.has(key)) {
        throw new McpToolError(`Component key "${key}" is duplicated.`)
      }
      const ancestors = parentKey === undefined ? [root] : paths.get(parentKey)
      if (!ancestors) {
        throw new McpToolError(
          `Parent component "${parentKey}" must appear before its children.`
        )
      }
      const component = sdk.screens.newComponent(definition)
      await validator.validateSettings({
        ancestors,
        component,
        settings: definition.settings,
        creating: true,
      })
      paths.set(key, [...ancestors, component])
      ancestors.at(-1)!._children?.push(component)
    }

    validator.validateTree(root)
    const { savedScreen, projectAssignment } =
      await sdk.screens.saveWithProjects({
        app,
        screen: {
          name,
          workspaceAppId: appId,
          routing: {
            route,
            roleId,
            homeScreen: !screens.some(
              screen => screen.workspaceAppId === appId
            ),
          },
          props: root,
        },
      })
    await events.screen.created(savedScreen)
    return {
      ...describeScreen(savedScreen),
      ...projectAssignmentWarning(projectAssignment),
    }
  })

export const updateScreen = async ({
  screenId,
  expectedRevision,
  patches,
}: z.infer<typeof updateScreenInput>) =>
  sdk.projects.doWithProjectAssignmentsLock(async () => {
    const screen = await findScreen({ screenId })
    if (screen._rev !== expectedRevision) {
      throw new McpToolError(
        "The screen changed. Inspect it again before editing."
      )
    }
    const app = await findApp(screen.workspaceAppId)
    const previousScreen = structuredClone(screen)
    const byId = new Map(
      [...walkComponents(screen.props)].map(component => [
        component._id,
        component,
      ])
    )
    const validator = sdk.screens.createComponentValidator({
      getTable: getNativeTable,
    })
    const changed = new Map<Component, Record<string, unknown>>()
    for (const patch of patches) {
      const component = byId.get(patch.componentId)
      if (!component) {
        throw new McpToolError(
          `Component "${patch.componentId}" not found on the screen.`
        )
      }
      changed.set(component, { ...changed.get(component), ...patch.settings })
    }
    for (const [component, settings] of changed) {
      const updated = { ...component, ...settings }
      await validator.validateSettings({
        component: updated,
        previousComponent: component,
        settings,
      })
      Object.assign(component, updated)
    }

    const { savedScreen, projectAssignment } =
      await sdk.screens.saveWithProjects({
        screen,
        app,
        previousScreen,
      })
    return {
      ...describeScreen(savedScreen),
      ...projectAssignmentWarning(projectAssignment),
    }
  })
