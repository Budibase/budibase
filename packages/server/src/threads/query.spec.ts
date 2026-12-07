jest.mock("../integrations", () => ({
  getIntegration: jest.fn(),
}))

jest.mock("@budibase/backend-core", () => {
  const actual = jest.requireActual("@budibase/backend-core")
  return {
    ...actual,
    context: {
      ...actual.context,
      doInWorkspaceContext: jest.fn((_appId: any, fn: any) => fn()),
      doInEnvironmentContext: jest.fn((_vars: any, fn: any) => fn()),
      getEnvironmentVariables: jest.fn(() => null),
      getWorkspaceDB: jest.fn(),
    },
  }
})

jest.mock("../sdk", () => ({
  __esModule: true,
  default: {
    queries: {
      enrichContext: jest.fn((fields: any) => Promise.resolve(fields)),
      enrichParameters: jest.fn((params: any) => Promise.resolve(params)),
    },
    datasources: {
      get: jest.fn(),
    },
  },
}))

jest.mock("./utils", () => {
  const actual = jest.requireActual("./utils")
  return {
    ...actual,
    default: {
      ...actual.default,
      threadSetup: jest.fn(),
      formatResponse: jest.fn((r: any) => r),
      getCachedVariable: jest.fn().mockResolvedValue(null),
      storeDynamicVariable: jest.fn(),
    },
  }
})

jest.mock("../integrations/queries/sql", () => ({
  interpolateSQL: jest.fn(),
}))

jest.mock("../integrations/utils", () => ({
  isSQL: jest.fn(() => false),
}))

jest.mock("../sdk/utils", () => ({
  ...jest.requireActual("../sdk/utils"),
  getEnvironmentVariables: jest.fn().mockResolvedValue({}),
}))

import { context } from "@budibase/backend-core"
import { getIntegration } from "../integrations"
import sdk from "../sdk"
import { execute } from "./query"
import { BodyType, SourceName } from "@budibase/types"
import type { QueryEvent } from "./definitions"
import * as jsRunner from "../jsRunner"

const buildEvent = (overrides: Partial<QueryEvent> = {}): QueryEvent => ({
  appId: "app_test",
  datasource: {
    _id: "ds_1",
    type: "datasource",
    source: SourceName.REST,
    config: { url: "https://new.example.com" },
    name: "Test DS",
    isSQL: false,
  },
  queryVerb: "read",
  fields: {
    path: "https://old.example.com/api/v1/users",
    queryString: "",
    headers: {},
    bodyType: BodyType.NONE,
  },
  parameters: {},
  transformer: null,
  schema: {},
  nullDefaultSupport: false,
  ...overrides,
})

const runEvent = (event: QueryEvent): Promise<string | undefined> => {
  return new Promise((resolve, reject) => {
    let capturedPath: string | undefined
    ;(getIntegration as jest.Mock).mockResolvedValue(async () => ({
      read: jest.fn(async (opts: any) => {
        capturedPath = opts.path
        return []
      }),
    }))
    execute(event, (err, _result) => {
      if (err) reject(err)
      else resolve(capturedPath)
    })
  })
}

const runEventForPreview = (
  event: QueryEvent
): Promise<Record<string, any> | undefined> => {
  return new Promise((resolve, reject) => {
    let capturedPreviewFields: Record<string, any> | undefined
    ;(getIntegration as jest.Mock).mockResolvedValue(async () => ({
      read: jest.fn(async (_query: any, opts: any) => {
        capturedPreviewFields = opts?.previewFields
        return []
      }),
    }))
    execute(event, (err, _result) => {
      if (err) reject(err)
      else resolve(capturedPreviewFields)
    })
  })
}

describe("QueryRunner - template datasource URL resolution", () => {
  beforeEach(() => {
    jest.clearAllMocks()
    ;(context.getEnvironmentVariables as jest.Mock).mockReturnValue(null)
    jest
      .mocked(sdk.queries.enrichContext)
      .mockImplementation(fields => Promise.resolve(fields))
  })

  it("allows JavaScript for saved defaults but not supplied parameters", async () => {
    await runEvent(
      buildEvent({
        parameters: {
          savedDefault: '{{ js "cmV0dXJuIDEyMw==" }}',
          suppliedParameter: '{{ js "cmV0dXJuIDEyMw==" }}',
        },
        parameterBindings: ["savedDefault"],
      })
    )

    expect(sdk.queries.enrichContext).toHaveBeenCalledWith(
      { savedDefault: '{{ js "cmV0dXJuIDEyMw==" }}' },
      undefined,
      { allowJS: true }
    )
    expect(sdk.queries.enrichContext).toHaveBeenCalledWith(
      { suppliedParameter: '{{ js "cmV0dXJuIDEyMw==" }}' },
      undefined
    )
  })

  it.each([
    ["supplied", [], undefined],
    ["saved", ["__proto__"], { allowJS: true }],
  ])(
    "preserves a __proto__ parameter when %s",
    async (_source, parameterBindings, options) => {
      const parameters = JSON.parse('{"__proto__":"value"}')

      await runEvent(buildEvent({ parameters, parameterBindings }))

      const calls = jest.mocked(sdk.queries.enrichContext).mock.calls
      const matchingCall = calls.find(
        ([fields, , opts]) =>
          Object.hasOwn(fields, "__proto__") &&
          (options ? opts?.allowJS : !opts)
      )
      expect(matchingCall?.[0]).toStrictEqual(parameters)
    }
  )

  it("does not execute JavaScript in supplied parameter values", async () => {
    jsRunner.init()
    const { enrichContext } = jest.requireActual(
      "../sdk/workspace/queries/queries"
    )
    jest
      .mocked(sdk.queries.enrichContext)
      .mockImplementationOnce(enrichContext)
      .mockImplementationOnce(enrichContext)
      .mockImplementationOnce(enrichContext)

    const path = await runEvent(
      buildEvent({
        fields: { path: "https://example.com/{{ trusted }}/{{ supplied }}" },
        parameters: {
          trusted: '{{ js "cmV0dXJuIDEyMw==" }}',
          supplied: '{{ js "cmV0dXJuIDQ1Ng==" }}',
        },
        parameterBindings: ["trusted"],
      })
    )

    expect(path).toBe("https://example.com/123/")
  })

  it("reuses enriched parameters when building the request preview", async () => {
    let parameterEvaluations = 0
    let requestPath: string | undefined
    let previewPath: string | undefined
    jest
      .mocked(sdk.queries.enrichContext)
      .mockImplementation(async (fields, inputs, options) => {
        if (options?.allowJS && Object.hasOwn(fields, "value")) {
          parameterEvaluations += 1
          return { value: `value-${parameterEvaluations}` }
        }
        if (typeof fields.path === "string") {
          const value = inputs && "value" in inputs ? inputs.value : ""
          return {
            ...fields,
            path: fields.path.replace("{{ value }}", String(value ?? "")),
          }
        }
        return fields
      })
    ;(getIntegration as jest.Mock).mockResolvedValue(async () => ({
      read: jest.fn(
        async (
          query: { path?: string },
          options: { previewFields?: { path?: string } }
        ) => {
          requestPath = query.path
          previewPath = options?.previewFields?.path
          return []
        }
      ),
    }))

    await new Promise<void>((resolve, reject) => {
      execute(
        buildEvent({
          includeRequest: true,
          fields: {
            path: "https://example.com/{{ value }}",
            queryString: "",
            headers: {},
            bodyType: BodyType.NONE,
          },
          parameters: { value: '{{ js "cmV0dXJuIDEyMw==" }}' },
          parameterBindings: ["value"],
        }),
        err => (err ? reject(err) : resolve())
      )
    })

    expect(parameterEvaluations).toBe(1)
    expect(requestPath).toBe("https://example.com/value-1")
    expect(previewPath).toBe(requestPath)
  })

  it("masks environment values in enriched preview parameters", async () => {
    ;(context.getEnvironmentVariables as jest.Mock).mockReturnValue({
      API_TOKEN: "secret-token",
    })
    let parameterEvaluations = 0
    jest
      .mocked(sdk.queries.enrichContext)
      .mockImplementation(async (fields, inputs) => {
        if (Object.hasOwn(fields, "token")) {
          parameterEvaluations += 1
          return { token: { "secret-token": "secret-token" } }
        }
        if (typeof fields.path === "string") {
          const token = inputs && "token" in inputs ? inputs.token : ""
          return {
            ...fields,
            path: fields.path.replace(
              "{{ token }}",
              typeof token === "string" ? token : ""
            ),
            headers:
              fields.headers && typeof fields.headers === "object"
                ? Object.fromEntries(
                    Object.entries(fields.headers).map(([key, value]) => [
                      key,
                      value === "{{ token }}" ? token : value,
                    ])
                  )
                : fields.headers,
          }
        }
        return fields
      })

    const previewFields = await runEventForPreview(
      buildEvent({
        includeRequest: true,
        fields: {
          path: "https://example.com/request",
          queryString: "",
          headers: { Authorization: "{{ token }}" },
          bodyType: BodyType.NONE,
        },
        parameters: { token: "{{ env.API_TOKEN }}" },
        parameterBindings: ["token"],
      })
    )

    expect(parameterEvaluations).toBe(1)
    expect(previewFields?.headers).toStrictEqual({
      Authorization: { "{{ env.API_TOKEN }}": "{{ env.API_TOKEN }}" },
    })
  })

  it("preserves saved parameter defaults in nested REST queries", async () => {
    const savedDefault = '{{ js "cmV0dXJuIDEyMw==" }}'
    ;(context.getWorkspaceDB as jest.Mock).mockReturnValue({
      get: jest.fn().mockResolvedValue({
        datasourceId: "ds_child",
        queryVerb: "read",
        fields: {
          path: "https://example.com/{{ shared }}",
          queryString: "",
          headers: {},
          bodyType: BodyType.NONE,
        },
        parameters: [{ name: "shared", default: "child default" }],
        transformer: null,
        schema: {},
        nullDefaultSupport: false,
      }),
    })
    jest.mocked(sdk.datasources.get).mockResolvedValue(buildEvent().datasource)

    await runEvent(
      buildEvent({
        datasource: {
          ...buildEvent().datasource,
          config: {
            url: "https://example.com",
            dynamicVariables: [
              {
                queryId: "query_child",
                name: "nested",
                value: "nested",
              },
            ],
          },
        },
        fields: {
          path: "https://example.com/{{ nested }}",
          queryString: "",
          headers: {},
          bodyType: BodyType.NONE,
        },
        parameters: { shared: savedDefault },
        parameterBindings: ["shared"],
      })
    )

    const trustedParameterCalls = jest
      .mocked(sdk.queries.enrichContext)
      .mock.calls.filter(
        ([parameters, , options]) =>
          parameters.shared === savedDefault && options?.allowJS
      )
    expect(trustedParameterCalls).toHaveLength(2)
  })

  it("preserves supplied falsy parameters in nested REST queries", async () => {
    ;(context.getWorkspaceDB as jest.Mock).mockReturnValue({
      get: jest.fn().mockResolvedValue({
        datasourceId: "ds_child",
        queryVerb: "read",
        fields: {
          path: "https://example.com/{{ shared }}",
          queryString: "",
          headers: {},
          bodyType: BodyType.NONE,
        },
        parameters: [
          {
            name: "shared",
            default: '{{ js "cmV0dXJuIDEyMw==" }}',
          },
        ],
        transformer: null,
        schema: {},
        nullDefaultSupport: false,
      }),
    })
    jest.mocked(sdk.datasources.get).mockResolvedValue(buildEvent().datasource)

    await runEvent(
      buildEvent({
        datasource: {
          ...buildEvent().datasource,
          config: {
            url: "https://example.com",
            dynamicVariables: [
              {
                queryId: "query_child",
                name: "nested",
                value: "nested",
              },
            ],
          },
        },
        fields: {
          path: "https://example.com/{{ nested }}",
          queryString: "",
          headers: {},
          bodyType: BodyType.NONE,
        },
        parameters: { shared: 0 },
        parameterBindings: [],
      })
    )

    expect(
      jest
        .mocked(sdk.queries.enrichContext)
        .mock.calls.some(
          ([parameters, , options]) =>
            parameters.shared === 0 && options?.allowJS !== true
        )
    ).toBe(true)
    expect(sdk.queries.enrichContext).not.toHaveBeenCalledWith(
      { shared: '{{ js "cmV0dXJuIDEyMw==" }}' },
      undefined,
      { allowJS: true }
    )
  })

  it("swaps the base URL for a template datasource when hosts differ", async () => {
    const event = buildEvent({
      datasource: {
        _id: "ds_1",
        type: "datasource",
        source: SourceName.REST,
        config: { url: "https://new.example.com" },
        name: "Test DS",
        isSQL: false,
        restTemplateId: "gitlab",
      },
    })
    const path = await runEvent(event)
    expect(path).toBe("https://new.example.com/api/v1/users")
  })

  it("does not swap when datasource has no config URL", async () => {
    const event = buildEvent({
      datasource: {
        _id: "ds_1",
        type: "datasource",
        source: SourceName.REST,
        config: {},
        name: "Test DS",
        isSQL: false,
        restTemplateId: "gitlab",
      },
    })
    const path = await runEvent(event)
    expect(path).toBe("https://old.example.com/api/v1/users")
  })

  it("does not swap for a non-template (custom) datasource", async () => {
    const path = await runEvent(buildEvent())
    expect(path).toBe("https://old.example.com/api/v1/users")
  })

  it("swaps base and preserves HBS bindings in the path segment", async () => {
    const event = buildEvent({
      datasource: {
        _id: "ds_1",
        type: "datasource",
        source: SourceName.REST,
        config: { url: "https://new.example.com" },
        name: "Test DS",
        isSQL: false,
        restTemplateId: "gitlab",
      },
      fields: {
        path: "https://old.example.com/api/{{version}}/users",
        queryString: "",
        headers: {},
        bodyType: BodyType.NONE,
      },
    })
    const path = await runEvent(event)
    expect(path).toBe("https://new.example.com/api/{{version}}/users")
  })

  it("resolves config.url HBS binding via static variables before swapping", async () => {
    const event = buildEvent({
      datasource: {
        _id: "ds_1",
        type: "datasource",
        source: SourceName.REST,
        config: {
          url: "{{host}}",
          staticVariables: { host: "https://new.example.com" },
        },
        name: "Test DS",
        isSQL: false,
        restTemplateId: "attio",
      },
      // This re-enforces the fact that fields.path is stored with
      // the spec's servers[0] URL as the base
      fields: {
        path: "https://api.attio.com/v2/objects/{{object}}",
        queryString: "",
        headers: {},
        bodyType: BodyType.NONE,
      },
    })
    const path = await runEvent(event)
    expect(path).toBe("https://new.example.com/v2/objects/{{object}}")
  })

  it("applies the swapped base URL to the request preview fields", async () => {
    const event = buildEvent({
      datasource: {
        _id: "ds_1",
        type: "datasource",
        source: SourceName.REST,
        config: { url: "https://new.example.com" },
        name: "Test DS",
        isSQL: false,
        restTemplateId: "gitlab",
      },
      includeRequest: true,
      previewConfig: { url: "https://new.example.com" },
    })
    const previewFields = await runEventForPreview(event)
    expect(previewFields?.path).toBe("https://new.example.com/api/v1/users")
  })

  it("resolves a static variable in the preview config URL before swapping", async () => {
    const event = buildEvent({
      datasource: {
        _id: "ds_1",
        type: "datasource",
        source: SourceName.REST,
        config: {
          url: "https://new.example.com",
          staticVariables: { host: "https://new.example.com" },
        },
        name: "Test DS",
        isSQL: false,
        restTemplateId: "attio",
      },
      includeRequest: true,
      previewConfig: { url: "{{host}}" },
    })
    const previewFields = await runEventForPreview(event)
    expect(previewFields?.path).toBe("https://new.example.com/api/v1/users")
  })

  it("does not rewrite the preview path for a non-template datasource", async () => {
    const event = buildEvent({
      includeRequest: true,
      previewConfig: { url: "https://new.example.com" },
    })
    const previewFields = await runEventForPreview(event)
    expect(previewFields?.path).toBe("https://old.example.com/api/v1/users")
  })

  it("still runs the query without a preview when the preview build fails", async () => {
    ;(context.getEnvironmentVariables as jest.Mock).mockImplementationOnce(
      () => {
        throw new Error("preview build failure")
      }
    )
    const event = buildEvent({ includeRequest: true })
    let capturedQuery: Record<string, any> | undefined
    let capturedPreviewFields: Record<string, any> | undefined
    ;(getIntegration as jest.Mock).mockResolvedValue(async () => ({
      read: jest.fn(async (query: any, opts: any) => {
        capturedQuery = query
        capturedPreviewFields = opts?.previewFields
        return []
      }),
    }))
    await new Promise<void>((resolve, reject) => {
      execute(event, err => (err ? reject(err) : resolve()))
    })
    expect(capturedQuery?.path).toBe("https://old.example.com/api/v1/users")
    expect(capturedPreviewFields).toBeUndefined()
  })

  it("falls back to datasource base when path host is an unresolved HBS binding", async () => {
    const event = buildEvent({
      datasource: {
        _id: "ds_1",
        type: "datasource",
        source: SourceName.REST,
        config: { url: "https://new.example.com" },
        name: "Test DS",
        isSQL: false,
        restTemplateId: "gitlab",
      },
      fields: {
        path: "{{myHost}}/api/v1/users",
        queryString: "",
        headers: {},
        bodyType: BodyType.NONE,
      },
    })
    const path = await runEvent(event)
    expect(path).toBe("https://new.example.com")
  })
})
