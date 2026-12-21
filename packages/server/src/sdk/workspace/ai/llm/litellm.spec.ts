import { constants, context, withEnv } from "@budibase/backend-core"
import { generator } from "@budibase/backend-core/tests"
import { licensing, quotas } from "@budibase/pro"
import {
  AIConfigType,
  BUDIBASE_AI_PROVIDER_ID,
  CustomAIProviderConfig,
} from "@budibase/types"
import nock from "nock"
import { Readable } from "stream"
import { withEnv as serverWithEnv } from "../../../../environment"
import {
  mockChatGPTResponse,
  mockOpenAIFileUpload,
} from "../../../../tests/utilities/mocks/ai/openai"
import { fetchModelMaxInputTokens, getKeySettings } from "../configs/litellm"
import { createLiteLLMOpenAI } from "./litellm"

jest.mock("../configs/litellm", () => ({
  fetchModelMaxInputTokens: jest.fn(),
  getKeySettings: jest.fn(),
}))

jest.mock("@budibase/pro", () => {
  const actual = jest.requireActual("@budibase/pro")
  return {
    ...actual,
    quotas: {
      ...actual.quotas,
      setBudibaseAICredits: jest.fn(),
    },
    licensing: {
      ...actual.licensing,
      keys: {
        ...actual.licensing.keys,
        getLicenseKey: jest.fn(),
      },
    },
  }
})

describe("createLiteLLMOpenAI", () => {
  afterEach(() => {
    jest.restoreAllMocks()
    nock.cleanAll()
  })

  it("sets the session trace and the workspace's agent identity", async () => {
    const sessionId = "chat-preview:session-id"
    const workspaceId = "app_dev_test-tenant_1"
    let requestBody: object | undefined
    const getKeySettingsMock = getKeySettings as jest.MockedFunction<
      typeof getKeySettings
    >
    const fetchModelMaxInputTokensMock =
      fetchModelMaxInputTokens as jest.MockedFunction<
        typeof fetchModelMaxInputTokens
      >

    getKeySettingsMock.mockResolvedValue({
      keyId: "key-id",
      secretKey: "secret-key",
      teamId: "team-id",
    })
    fetchModelMaxInputTokensMock.mockResolvedValue(undefined)
    mockChatGPTResponse("hello", {
      baseUrl: "http://litellm.local",
      onRequest: body => {
        requestBody = body
      },
    })

    const aiConfig: CustomAIProviderConfig = {
      _id: "config-1",
      name: "OpenAI",
      provider: "openai",
      model: "gpt-5-mini",
      configType: AIConfigType.COMPLETIONS,
      updatedAt: new Date().toISOString(),
      createdAt: new Date().toISOString(),
      liteLLMModelId: "litellm-model-id",
      credentialsFields: {},
    }

    await context.doInWorkspaceContext(workspaceId, async () => {
      await serverWithEnv(
        {
          LITELLM_URL: "http://litellm.local/v1",
        },
        async () => {
          const llm = await createLiteLLMOpenAI(
            aiConfig,
            sessionId,
            undefined,
            "agent-1"
          )
          await llm.chat.doGenerate({
            providerOptions: { openai: { user: "caller-supplied" } },
            prompt: [
              {
                role: "user",
                content: [{ type: "text", text: "hello" }],
              },
            ],
          })
        }
      )
      expect(requestBody).toMatchObject({
        litellm_session_id: sessionId,
        litellm_trace_id: sessionId,
        user: `bb-agent-v2:${context.getTenantId()}:${workspaceId}:agent-1`,
        metadata: { session_id: sessionId },
      })
    })
  })

  it("syncs quota usage after BBAI responses in self host", async () => {
    const setBudibaseAICreditsMock =
      quotas.setBudibaseAICredits as jest.MockedFunction<
        typeof quotas.setBudibaseAICredits
      >
    const getLicenseKeyMock = licensing.keys
      .getLicenseKey as jest.MockedFunction<typeof licensing.keys.getLicenseKey>
    const getKeySettingsMock = getKeySettings as jest.MockedFunction<
      typeof getKeySettings
    >
    const fetchModelMaxInputTokensMock =
      fetchModelMaxInputTokens as jest.MockedFunction<
        typeof fetchModelMaxInputTokens
      >

    getLicenseKeyMock.mockResolvedValue("license-key")
    getKeySettingsMock.mockResolvedValue({
      keyId: "key-id",
      secretKey: "secret-key",
      teamId: "team-id",
    })
    fetchModelMaxInputTokensMock.mockResolvedValue(undefined)

    mockChatGPTResponse("hello", {
      baseUrl: "http://litellm.local",
    })

    const monthlyCredits = generator.integer()
    const quotaNock = nock("https://budibase.app")
      .get("/api/ai/quotas")
      .matchHeader(constants.Header.LICENSE_KEY, "license-key")
      .reply(200, { monthlyCredits }, { "content-type": "application/json" })

    const aiConfig: CustomAIProviderConfig = {
      _id: "config-1",
      name: "BBAI",
      provider: BUDIBASE_AI_PROVIDER_ID,
      model: "gpt-5-mini",
      configType: AIConfigType.COMPLETIONS,
      updatedAt: new Date().toISOString(),
      createdAt: new Date().toISOString(),
      liteLLMModelId: "litellm-model-id",
      credentialsFields: {},
    }

    await serverWithEnv(
      {
        LITELLM_URL: "http://litellm.local/v1",
      },
      async () => {
        await withEnv(
          {
            SELF_HOSTED: true,
            BUDICLOUD_URL: "https://budibase.app",
          },
          async () => {
            const llm = await createLiteLLMOpenAI(aiConfig)
            await llm.chat.doGenerate({
              prompt: [
                {
                  role: "user",
                  content: [{ type: "text", text: "hello" }],
                },
              ],
            })
          }
        )
      }
    )

    // Await to allow the background setBudibaseAICredits to execute
    await new Promise(r => setTimeout(r, 500))

    expect(quotaNock.isDone()).toBe(true)
    expect(setBudibaseAICreditsMock).toHaveBeenCalledTimes(1)
    expect(setBudibaseAICreditsMock).toHaveBeenCalledWith(monthlyCredits)
  })

  it("uploads files and unwraps encoded LiteLLM file ids", async () => {
    const getKeySettingsMock = getKeySettings as jest.MockedFunction<
      typeof getKeySettings
    >
    getKeySettingsMock.mockResolvedValue({
      keyId: "key-id",
      secretKey: "secret-key",
      teamId: "team-id",
    })

    const aiConfig: CustomAIProviderConfig = {
      _id: "config-2",
      name: "BBAI",
      provider: BUDIBASE_AI_PROVIDER_ID,
      model: "gpt-5-mini",
      configType: AIConfigType.COMPLETIONS,
      updatedAt: new Date().toISOString(),
      createdAt: new Date().toISOString(),
      liteLLMModelId: "litellm-model-id",
      credentialsFields: {},
    }

    const innerFileId = "file-real-id"
    const encodedFileId = `file-${Buffer.from(
      `litellm:${innerFileId};meta`
    ).toString("base64")}`

    mockOpenAIFileUpload(encodedFileId, {
      baseUrl: "http://litellm.local",
    })

    await serverWithEnv({ LITELLM_URL: "http://litellm.local" }, async () => {
      const llm = await createLiteLLMOpenAI(aiConfig)
      const stream = Readable.from(Buffer.from("hello"))
      const fileId = await llm.uploadFile!(stream, "doc.txt")
      expect(fileId).toBe(innerFileId)
    })
  })

  it("throws when LiteLLM file upload response has no id", async () => {
    const getKeySettingsMock = getKeySettings as jest.MockedFunction<
      typeof getKeySettings
    >
    getKeySettingsMock.mockResolvedValue({
      keyId: "key-id",
      secretKey: "secret-key",
      teamId: "team-id",
    })

    const aiConfig: CustomAIProviderConfig = {
      _id: "config-3",
      name: "BBAI",
      provider: BUDIBASE_AI_PROVIDER_ID,
      model: "gpt-5-mini",
      configType: AIConfigType.COMPLETIONS,
      updatedAt: new Date().toISOString(),
      createdAt: new Date().toISOString(),
      liteLLMModelId: "litellm-model-id",
      credentialsFields: {},
    }

    mockOpenAIFileUpload("unused", {
      baseUrl: "http://litellm.local",
      status: 200,
      error: {},
    })

    await serverWithEnv({ LITELLM_URL: "http://litellm.local" }, async () => {
      const llm = await createLiteLLMOpenAI(aiConfig)
      await expect(
        llm.uploadFile!(Readable.from(Buffer.from("hello")), "doc.txt")
      ).rejects.toThrow("File id not found")
    })
  })

  it("uploads files through shared OpenAI mock helper", async () => {
    const getKeySettingsMock = getKeySettings as jest.MockedFunction<
      typeof getKeySettings
    >
    getKeySettingsMock.mockResolvedValue({
      keyId: "key-id",
      secretKey: "secret-key",
      teamId: "team-id",
    })

    const aiConfig: CustomAIProviderConfig = {
      _id: "config-4",
      name: "BBAI",
      provider: BUDIBASE_AI_PROVIDER_ID,
      model: "gpt-5-mini",
      configType: AIConfigType.COMPLETIONS,
      updatedAt: new Date().toISOString(),
      createdAt: new Date().toISOString(),
      liteLLMModelId: "litellm-model-id",
      credentialsFields: {},
    }

    mockOpenAIFileUpload("file-openai-mock", {
      baseUrl: "http://litellm.local",
    })

    await serverWithEnv({ LITELLM_URL: "http://litellm.local" }, async () => {
      const llm = await createLiteLLMOpenAI(aiConfig)
      const fileId = await llm.uploadFile!(
        Readable.from(Buffer.from("hello")),
        "doc.txt"
      )
      expect(fileId).toBe("file-openai-mock")
    })
  })
})
