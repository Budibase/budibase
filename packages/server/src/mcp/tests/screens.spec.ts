import { roles } from "@budibase/backend-core"
import sdk from "../../sdk"
import TestConfiguration from "../../tests/utilities/TestConfiguration"
import { basicScreen, powerScreen } from "../../tests/utilities/structures"
import { createScreen, getScreen, updateScreen } from "../tools/screens"
import { inspectWorkspace } from "../tools/workspace"

describe("MCP screens", () => {
  const config = new TestConfiguration()
  beforeAll(async () => {
    await config.init()
  })
  afterAll(() => config.end())

  const component = (key: string) => ({
    key,
    name: key,
    type: `@budibase/standard-components/${key}`,
    settings: {},
  })
  const form = component("form")
  const group = component("fieldgroup")
  const container = { ...component("container"), parentKey: form.key }
  const text = component("textv2")

  it("links screens without an app ID to the default app", async () => {
    await config.doInContext(undefined, async () => {
      const appId = config.getDefaultWorkspaceAppId()
      const screen = await sdk.screens.create({
        ...basicScreen("/legacy"),
        workspaceAppId: "",
      })
      expect(await getScreen({ screenId: screen._id! })).toMatchObject({
        appId,
      })
      const { screens } = await inspectWorkspace()
      expect(screens).toContainEqual(
        expect.objectContaining({
          appId,
          screenId: screen._id,
          builderPath: `/builder/workspace/${config.getDevWorkspaceId()}/design/${appId}/${screen._id}`,
        })
      )
    })
  })

  it.each([
    {
      components: [{ ...container, parentKey: "missing" }],
      message: "must appear before",
    },
    {
      components: [text, { ...container, parentKey: text.key }],
      message: "cannot contain",
    },
    { components: [group], message: 'requires a "form" ancestor' },
    {
      components: [
        form,
        container,
        { ...form, key: "nested", parentKey: container.key },
      ],
      message: "cannot contain",
    },
  ])("rejects invalid nesting ($message)", async ({ components, message }) => {
    await config.doInContext(undefined, async () => {
      await expect(
        createScreen({
          appId: config.getDefaultWorkspaceAppId(),
          name: "Invalid",
          route: "/invalid",
          components,
        })
      ).rejects.toThrow(message)
    })
  })

  it("creates a BASIC screen with a field group nested inside a form", async () => {
    await config.doInContext(undefined, async () => {
      const screen = await createScreen({
        appId: config.getDefaultWorkspaceAppId(),
        name: "Nested",
        route: "/nested",
        components: [form, container, { ...group, parentKey: container.key }],
      })
      const saved = (await sdk.screens.fetch()).find(
        item => item._id === screen.screenId
      )
      expect(saved?.routing.roleId).toBe(roles.BUILTIN_ROLE_IDS.BASIC)
      expect(saved?.props).toHaveProperty(
        "_children.0._children.0._children.0._component",
        group.type
      )
    })
  })

  it("rejects an app ID passed as a screen ID", async () => {
    await config.doInContext(undefined, async () => {
      await expect(
        getScreen({ screenId: config.getDefaultWorkspaceAppId() })
      ).rejects.toThrow("Screen not found")
    })
  })

  it("allows the same route for a different role", async () => {
    await config.createScreen(powerScreen("/shared"))
    await config.doInContext(undefined, async () => {
      const result = await createScreen({
        appId: config.getDefaultWorkspaceAppId(),
        name: "Shared",
        route: "/shared",
        components: [],
      })
      expect(result.route).toBe("/shared")
    })
  })

  it("rejects a duplicate route in an existing app", async () => {
    await config.createScreen(basicScreen("/Existing"))
    await config.doInContext(undefined, async () => {
      await expect(
        createScreen({
          appId: config.getDefaultWorkspaceAppId(),
          name: "Duplicate",
          route: "/existing",
          components: [],
        })
      ).rejects.toThrow("already exists")
    })
  })

  it("rejects a stale screen revision and preserves the latest edit", async () => {
    const saved = await config.createScreen(basicScreen("/concurrent"))
    await config.doInContext(undefined, async () => {
      const screenId = saved._id!
      const original = await getScreen({ screenId })
      const patch = {
        op: "update_component" as const,
        componentId: original.components._id!,
        settings: { gap: "L" },
      }
      const input = { screenId, expectedRevision: original.screenRevision! }
      const updated = await updateScreen({
        ...input,
        patches: [patch],
      })
      await expect(
        updateScreen({
          ...input,
          patches: [{ ...patch, settings: { gap: "S" } }],
        })
      ).rejects.toThrow("screen changed")
      expect(await getScreen({ screenId })).toEqual(updated)
    })
  })

  it("rejects invalid patches without saving earlier changes", async () => {
    const saved = await config.createScreen(basicScreen("/unchanged"))
    await config.doInContext(undefined, async () => {
      const screenId = saved._id!
      const original = await getScreen({ screenId })
      await expect(
        updateScreen({
          screenId,
          expectedRevision: original.screenRevision!,
          patches: [
            {
              op: "update_component",
              componentId: original.components._id!,
              settings: { gap: "L" },
            },
            {
              op: "update_component",
              componentId: original.components._children![0]._id!,
              settings: { typo: "Invalid" },
            },
          ],
        })
      ).rejects.toThrow('Invalid setting "typo"')
      expect(await getScreen({ screenId })).toEqual(original)
    })
  })

  it("preserves Builder settings by column when adding and toggling fields", async () => {
    const table = await config.createTable()
    const screen = basicScreen("/custom-fields")
    const form = screen.props._children![0]
    form._component = "@budibase/standard-components/formblock"
    form.dataSource = {
      type: "table",
      tableId: table._id,
      resourceId: table._id,
    }
    const original = {
      field: "name",
      active: true,
      _component: "@budibase/standard-components/stringfield",
      label: "Asset name",
      placeholder: "Enter the asset name",
    }
    form.fields = [original]
    const saved = await config.createScreen(screen)
    await config.doInContext(undefined, async () => {
      const screenId = saved._id!
      await updateScreen({
        screenId,
        expectedRevision: saved._rev!,
        patches: [
          {
            op: "update_component",
            componentId: form._id!,
            settings: {
              fields: [
                { field: "description", active: true },
                { name: "name", active: false },
              ],
            },
          },
        ],
      })
      const result = await getScreen({ screenId })
      expect(result.components._children![0].fields).toEqual([
        { field: "description", active: true },
        { ...original, active: false },
      ])
    })
  })

  it("edits a Builder screen without rewriting its old field configuration", async () => {
    const screen = basicScreen("/original")
    const form = screen.props._children![0]
    form._component = "@budibase/standard-components/formblock"
    form.fields = ["Name"]
    const saved = await config.createScreen(screen)
    await config.doInContext(undefined, async () => {
      await updateScreen({
        screenId: saved._id!,
        expectedRevision: saved._rev!,
        patches: [
          {
            op: "update_component",
            componentId: form._id!,
            settings: { title: "Changed" },
          },
        ],
      })
      const result = await getScreen({ screenId: saved._id! })
      expect(result.components._children).toMatchObject([
        { title: "Changed", fields: ["Name"] },
      ])
    })
  })
})
