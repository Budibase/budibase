import { roles } from "@budibase/backend-core"
import sdk from "../../sdk"
import TestConfiguration from "../../tests/utilities/TestConfiguration"
import { basicScreen } from "../../tests/utilities/structures"
import { createScreen, getScreen, updateScreen } from "../tools/screens"
import { inspectWorkspace } from "../tools/workspace"

describe("MCP screens", () => {
  const config = new TestConfiguration()
  beforeAll(async () => {
    await config.init()
  })
  afterAll(() => config.end())

  const text = {
    key: "text",
    type: "@budibase/standard-components/textv2",
    name: "Text",
    settings: { text: "Hello" },
  }
  const container = {
    key: "container",
    type: "@budibase/standard-components/container",
    name: "Container",
    settings: {},
  }

  it("links screens without an app ID to the default app", async () => {
    await config.doInContext(undefined, async () => {
      const appId = config.getDefaultWorkspaceAppId()
      const screen = await sdk.screens.create({
        ...basicScreen("/legacy"),
        workspaceAppId: "",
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

  const form = {
    ...container,
    key: "form",
    type: "@budibase/standard-components/form",
  }
  const group = {
    ...container,
    key: "group",
    type: "@budibase/standard-components/fieldgroup",
  }
  it.each([
    { components: [group], message: 'requires a "form" ancestor' },
    {
      components: [
        form,
        { ...container, parentKey: form.key },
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
        components: [
          form,
          { ...container, parentKey: form.key },
          { ...group, parentKey: container.key },
        ],
      })
      const saved = (await sdk.screens.fetch()).find(
        item => item._id === screen.screenId
      )
      expect(saved?.routing.roleId).toBe(roles.BUILTIN_ROLE_IDS.BASIC)
      expect(screen.components._children).toMatchObject([
        {
          _component: form.type,
          _children: [
            {
              _component: container.type,
              _children: [{ _component: group.type }],
            },
          ],
        },
      ])
    })
  })

  it.each([
    { key: "missing", message: "must appear before" },
    { key: "text", message: "cannot contain" },
  ])("rejects an invalid parent $key", async ({ key, message }) => {
    await config.doInContext(undefined, async () => {
      await expect(
        createScreen({
          appId: config.getDefaultWorkspaceAppId(),
          name: "Invalid",
          route: "/invalid",
          components: [text, { ...container, parentKey: key }],
        })
      ).rejects.toThrow(message)
    })
  })

  it("rejects a duplicate route in an existing app", async () => {
    await config.createScreen(basicScreen("/existing"))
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
      const updated = await updateScreen({ ...input, patches: [patch] })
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

  it("edits a Builder screen without rewriting its old field configuration", async () => {
    const screen = basicScreen("/original")
    const form = screen.props._children![0]
    form._component = "@budibase/standard-components/formblock"
    form.fields = ["Name"]
    const saved = await config.createScreen(screen)
    await config.doInContext(undefined, async () => {
      const screenId = saved._id!
      const original = await getScreen({ screenId })
      const input = {
        screenId,
        expectedRevision: original.screenRevision!,
        patches: [
          {
            op: "update_component" as const,
            componentId: form._id!,
            settings: { title: "Changed" },
          },
        ],
      }
      await updateScreen(input)
      const result = await getScreen({ screenId })
      expect(result.components._children).toMatchObject([
        { title: "Changed", fields: ["Name"] },
      ])
    })
  })
})
