import { z } from "zod"
import { events, roles } from "@budibase/backend-core"
import type { Component, Screen } from "@budibase/types"
import sdk from "../../sdk"
import { projectAssignmentResult } from "../../utilities/projects"
import { createComponentValidator } from "../componentValidation"
import { resourceIdSchema, resourceNameSchema } from "../schemas"
import { McpToolError } from "../toolError"
import { appInput } from "./apps"
import {
  componentInput,
  componentSettings,
  newComponent,
  walkComponents,
} from "./components"
import { screenSummary } from "./workspace"

export const screenInput = z.strictObject({ screenId: resourceIdSchema })

export const createScreenInput = appInput.extend({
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
  const screen = (await sdk.screens.fetch()).find(
    screen => screen._id === screenId
  )
  if (!screen) {
    throw new McpToolError("Screen not found in the configured workspace.")
  }
  return screen
}

export const getScreen = async (input: z.infer<typeof screenInput>) =>
  describeScreen(await findScreen(input))

export const createScreen = async ({
  appId,
  name,
  route,
  components: definitions,
}: z.infer<typeof createScreenInput>) =>
  sdk.projects.doWithProjectAssignmentsLock(async () => {
    const app = (await sdk.workspaceApps.fetch()).find(app => app._id === appId)
    if (!app?._id) {
      throw new McpToolError("App not found in the configured workspace.")
    }
    const appScreens = (await sdk.screens.fetch()).filter(
      screen => screen.workspaceAppId === appId
    )
    if (appScreens.some(screen => screen.routing.route === route)) {
      throw new McpToolError(
        `Screen route "${route}" already exists in this app.`
      )
    }

    const root = newComponent({
      type: "@budibase/standard-components/container",
      name,
      settings: { layout: "flex", direction: "column", size: "grow", gap: "M" },
    })
    const validator = createComponentValidator()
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
      const component = newComponent(definition)
      validator.validateChild({
        ancestors,
        child: component._component,
      })
      await validator.validateSettings({
        component,
        settings: definition.settings,
        creating: true,
      })
      paths.set(key, [...ancestors, component])
      ancestors.at(-1)!._children?.push(component)
    }

    const savedResource = await sdk.screens.create({
      name,
      workspaceAppId: appId,
      routing: {
        route,
        roleId: roles.BUILTIN_ROLE_IDS.BASIC,
        homeScreen: appScreens.length === 0,
      },
      props: root,
    })
    await projectAssignmentResult(
      sdk.projects.propagateProjectDependencyChanges({
        rootResourceId: app._id,
        currentProjectIds: app.projectIds,
        previousProjectIds: app.projectIds,
        savedResource,
      })
    )
    await events.screen.created(savedResource)
    return describeScreen(savedResource)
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
    const app = (await sdk.workspaceApps.fetch()).find(
      app => app._id === screen.workspaceAppId
    )
    if (!app?._id) {
      throw new McpToolError(
        "The screen's app was not found in the configured workspace."
      )
    }

    const previousResource = structuredClone(screen)
    const byId = new Map(
      [...walkComponents(screen.props)].map(component => [
        component._id,
        component,
      ])
    )
    const validator = createComponentValidator()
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
      Object.assign(component, settings)
      await validator.validateSettings({ component, settings })
    }

    const savedResource = await sdk.screens.update(screen)
    await projectAssignmentResult(
      sdk.projects.propagateProjectDependencyChanges({
        rootResourceId: app._id,
        currentProjectIds: app.projectIds,
        previousProjectIds: app.projectIds,
        previousResource,
        savedResource,
      })
    )
    return describeScreen(savedResource)
  })
