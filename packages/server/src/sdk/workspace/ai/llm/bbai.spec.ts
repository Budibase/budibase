import { quotas } from "@budibase/pro"
import { context } from "@budibase/backend-core"
import {
  mockChatGPTResponse,
  mockChatGPTStreamResponse,
} from "../../../../tests/utilities/mocks/ai/openai"
import { getPool, resetHttpMocking } from "../../../../tests/jestEnv"
import { withEnv } from "../../../../environment"
import { createBBAIClient, getBBAIKey } from "./bbai"

jest.mock("@budibase/types", () => {
  const actual = jest.requireActual("@budibase/types")
  return {
    ...actual,
    BUDIBASE_AI_MODEL_MAP: {
      ...actual.BUDIBASE_AI_MODEL_MAP,
      "budibase/gpt-5-mini": {
        provider: "openai",
        model: "gpt-5-mini",
      },
    },
  }
})

jest.mock("@budibase/pro", () => {
  const actual = jest.requireActual("@budibase/pro")
  return {
    ...actual,
    quotas: {
      ...actual.quotas,
      incrementBudibaseAICredits: jest.fn(),
      throwIfBudibaseAICreditsExceeded: jest.fn().mockResolvedValue(undefined),
    },
  }
})

describe("createBBAIClient", () => {
  const incrementCreditsMock =
    quotas.incrementBudibaseAICredits as jest.MockedFunction<
      typeof quotas.incrementBudibaseAICredits
    >

  afterEach(() => {
    jest.restoreAllMocks()
    jest.clearAllMocks()
  })

  beforeEach(async () => {
    await resetHttpMocking()
  })

  it("passes through model names to LiteLLM", async () => {
    mockChatGPTResponse("hello world")

    await withEnv(
      {
        BBAI_LITELLM_KEY: "sk-test-key",
      },
      async () => {
        const { chat } = await createBBAIClient("unsupported-model")
        await chat.doGenerate({
          prompt: [
            {
              role: "user",
              content: [{ type: "text", text: "hello" }],
            },
          ],
        })
      }
    )

    expect(incrementCreditsMock).toHaveBeenCalledTimes(1)
    expect(incrementCreditsMock).toHaveBeenCalledWith(7)
  })

  it("binds an agent request to its tenant and workspace", async () => {
    let requestBody: object | undefined
    mockChatGPTResponse("hello world", {
      onRequest: body => {
        requestBody = body
      },
    })

    const workspaceId = "app_dev_test-tenant_1"
    await context.doInWorkspaceContext(workspaceId, async () => {
      await withEnv({ BBAI_LITELLM_KEY: "sk-test-key" }, async () => {
        const { chat } = await createBBAIClient(
          "budibase/v1",
          "chat-preview:session-id",
          undefined,
          undefined,
          "agent-1"
        )
        await chat.doGenerate({
          providerOptions: { openai: { user: "caller-supplied" } },
          prompt: [
            {
              role: "user",
              content: [{ type: "text", text: "hello" }],
            },
          ],
        })
      })

      expect(requestBody).toMatchObject({
        user: `bb-agent-v2:${context.getTenantId()}:${workspaceId}:agent-1`,
      })
    })
  })

  it("increments credits for generate calls", async () => {
    mockChatGPTResponse("hello world")

    await withEnv(
      {
        BBAI_LITELLM_KEY: "sk-test-key",
      },
      async () => {
        const { chat } = await createBBAIClient("budibase/v1")
        await chat.doGenerate({
          prompt: [
            {
              role: "user",
              content: [{ type: "text", text: "hello" }],
            },
          ],
        })
      }
    )

    expect(incrementCreditsMock).toHaveBeenCalledTimes(1)
    expect(incrementCreditsMock).toHaveBeenCalledWith(7)
  })

  it("increments credits for stream calls", async () => {
    mockChatGPTStreamResponse("Hello user. How are you today?")

    await withEnv(
      {
        BBAI_LITELLM_KEY: "sk-test-key",
      },
      async () => {
        const { chat } = await createBBAIClient("budibase/v1")
        const result = await chat.doStream({
          prompt: [
            {
              role: "user",
              content: [{ type: "text", text: "hi bbai!" }],
            },
          ],
        })

        const reader = result.stream.getReader()

        for (
          let next = await reader.read();
          !next.done;
          next = await reader.read()
        ) {
          // Read all stream
        }
        reader.releaseLock()
      }
    )

    expect(incrementCreditsMock).toHaveBeenCalledTimes(1)
    expect(incrementCreditsMock).toHaveBeenCalledWith(20)
  })

  it("increments credits for OpenAI models", async () => {
    mockChatGPTResponse("hello world")

    await withEnv(
      {
        BBAI_LITELLM_KEY: "sk-test-key",
      },
      async () => {
        const { chat } = await createBBAIClient("budibase/gpt-5-mini")
        await chat.doGenerate({
          prompt: [
            {
              role: "user",
              content: [{ type: "text", text: "hello" }],
            },
          ],
        })
      }
    )

    expect(incrementCreditsMock).toHaveBeenCalledTimes(1)
    expect(incrementCreditsMock).toHaveBeenCalledWith(7)
  })

  it("fails fast with a clear error when the Budibase AI key is missing", async () => {
    await withEnv({ BBAI_LITELLM_KEY: undefined }, async () => {
      await expect(createBBAIClient("budibase/v1")).rejects.toThrow(
        /Budibase AI is not configured/
      )
    })

    expect(incrementCreditsMock).not.toHaveBeenCalled()
  })

  it("surfaces authorization failures for non-budibase models", async () => {
    const pool = getPool("https://api.openai.com")

    pool
      .intercept({
        path: "/v1/chat/completions",
        method: "POST",
      })
      .reply(403, {
        error: {
          message: "Not allowed to access model",
          type: "permission_error",
        },
      })

    await withEnv(
      {
        BBAI_LITELLM_KEY: "sk-test-key",
      },
      async () => {
        const { chat } = await createBBAIClient("openai/gpt-5")
        await expect(
          chat.doGenerate({
            prompt: [
              {
                role: "user",
                content: [{ type: "text", text: "hello" }],
              },
            ],
          })
        ).rejects.toThrow("Not allowed to access model")
      }
    )
  })
})

describe("getBBAIKey", () => {
  it("returns the configured Budibase AI key", async () => {
    await withEnv({ BBAI_LITELLM_KEY: "sk-test-key" }, async () => {
      expect(getBBAIKey()).toEqual("sk-test-key")
    })
  })

  it("throws an explicit error when the key is not configured", async () => {
    await withEnv({ BBAI_LITELLM_KEY: undefined }, async () => {
      expect(() => getBBAIKey()).toThrow(
        /Budibase AI is not configured.*BBAI_LITELLM_KEY/
      )
    })
  })

  it("throws when the key is an empty string", async () => {
    await withEnv({ BBAI_LITELLM_KEY: "" }, async () => {
      expect(() => getBBAIKey()).toThrow(/Budibase AI is not configured/)
    })
  })
})
