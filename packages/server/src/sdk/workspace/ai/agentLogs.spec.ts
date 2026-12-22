import cloneDeep from "lodash/cloneDeep"
import nock from "nock"
import { constants, context } from "@budibase/backend-core"
import { mocks } from "@budibase/backend-core/tests"
import { licensing } from "@budibase/pro"
import { AGENT_LOG_SESSION_TABLE_ID } from "../sqs/staticTables"
import environment from "../../../environment"
import TestConfiguration from "../../../tests/utilities/TestConfiguration"
import type {
  AgentLogSessionIndexDoc,
  LiteLLMRequestRecord,
} from "@budibase/types"
import { getExpectedEndUser } from "./agentLogs/shared"
import {
  addSessionLog,
  clearOldHistory,
  exportSession,
  fetchRequestDetail,
  fetchSessions,
  fetchSessionDetail,
  getExpiredSessions,
  oldestLogDate,
} from "./agentLogs"

function getSessionDocId(agentId: string, sessionId: string): string {
  return `agentlogsession_${encodeURIComponent(agentId)}_${encodeURIComponent(
    sessionId
  )}`
}

function createSessionDoc(
  overrides: Partial<AgentLogSessionIndexDoc> & {
    agentId: string
    sessionId: string
    startTime: string
    lastActivityAt: string
  }
): AgentLogSessionIndexDoc {
  const now = new Date().toISOString()

  return {
    _id: getSessionDocId(overrides.agentId, overrides.sessionId),
    tableId: AGENT_LOG_SESSION_TABLE_ID,
    type: "agent_log_session",
    trigger: "Slack",
    isPreview: false,
    firstInput: "",
    requestIds: JSON.stringify([]),
    operations: 1,
    status: "success",
    createdAt: now,
    updatedAt: now,
    ...overrides,
  }
}

function buildLiteLLMSummaryRow({
  requestId,
  user = "bb-agent:agent-1",
  sessionId = "session-1",
}: {
  requestId: string
  user?: string
  sessionId?: string
}) {
  return {
    request_id: requestId,
    session_id: sessionId,
    model: "gpt-5",
    prompt_tokens: 10,
    completion_tokens: 20,
    spend: 0.01,
    status: "success",
    startTime: "2026-03-08T10:00:00.000Z",
    endTime: "2026-03-08T10:00:10.000Z",
    user: "default_user_id",
    end_user: user,
    metadata: {},
  }
}

function buildLiteLLMPayload({
  requestId = "req-1",
  user = "bb-agent:agent-1",
}: {
  requestId?: string
  user?: string
}) {
  return {
    proxy_server_request: {
      user,
      model: "gpt-5",
      messages: [
        {
          role: "user",
          content: "Question",
        },
      ],
    },
    response: {
      request_id: requestId,
      model: "gpt-5",
      choices: [{ message: { content: "ok" } }],
    },
  }
}

function mockLiteLLMSummary(
  rows: Array<ReturnType<typeof buildLiteLLMSummaryRow>>,
  {
    times = 1,
    onQuery,
  }: {
    times?: number
    onQuery?: (query: Record<string, string | string[] | undefined>) => void
  } = {}
) {
  return nock(environment.LITELLM_URL)
    .get("/spend/logs/v2")
    .times(times)
    .query(query => {
      onQuery?.(query as Record<string, string | string[] | undefined>)
      return true
    })
    .reply(200, {
      data: rows,
      total: rows.length,
      total_pages: 1,
    })
}

function mockLiteLLMPayload(
  requestId: string,
  payload: ReturnType<typeof buildLiteLLMPayload> | null
) {
  const request = nock(environment.LITELLM_URL).get(
    `/spend/logs/ui/${encodeURIComponent(requestId)}`
  )

  if (!payload) {
    return request.reply(404)
  }

  return request.reply(200, payload)
}

function mockLiteLLMSessionRows(rows: LiteLLMRequestRecord[]) {
  return nock(environment.LITELLM_URL)
    .get("/spend/logs/session/ui")
    .query(true)
    .reply(200, {
      data: rows,
      total: rows.length,
      total_pages: 1,
    })
}

describe("agentLogs", () => {
  const config = new TestConfiguration()
  const request = {
    agentId: "agent-1",
    sessionId: "session-1",
    requestId: "req-1",
  }

  function logUsers() {
    const agent = {
      agentId: request.agentId,
      tenantId: config.getTenantId(),
      workspaceId: config.getProdWorkspaceId(),
    }
    return {
      legacy: "bb-agent:agent-1",
      omitted: "",
      production: getExpectedEndUser(agent),
      development: getExpectedEndUser({
        ...agent,
        workspaceId: config.getDevWorkspaceId(),
      }),
      otherTenant: getExpectedEndUser({ ...agent, tenantId: "other-tenant" }),
      otherWorkspace: getExpectedEndUser({
        ...agent,
        workspaceId: "app_prod_other",
      }),
      otherAgent: getExpectedEndUser({ ...agent, agentId: "agent-2" }),
    }
  }

  const withEnvironment = async <T>(
    environment: "development" | "production",
    task: () => Promise<T>
  ): Promise<T> => {
    const workspaceId =
      environment === "development"
        ? config.getDevWorkspaceId()
        : config.getProdWorkspaceId()
    return await config.doInContext(workspaceId, task)
  }

  const withWorkspace = async <T>(task: () => Promise<T>): Promise<T> => {
    return await withEnvironment("production", task)
  }

  const saveSessionDoc = async (
    doc: AgentLogSessionIndexDoc,
    environment: "development" | "production" = "production"
  ) => {
    return await withEnvironment(environment, async () => {
      const response = await context.getWorkspaceDB().put(doc)
      return {
        ...doc,
        _rev: response.rev,
      }
    })
  }

  const saveAgent = async (agentId: string) => {
    return await withWorkspace(async () => {
      const now = new Date().toISOString()
      const agent = {
        _id: agentId,
        name: "Support Agent",
        aiconfig: "",
        live: true,
        icon: "robot",
        iconColor: "#6a9bcc",
        createdAt: now,
        operations: [
          {
            id: "operation_1",
            name: "Main operation",
            live: false,
            enabledTools: [],
          },
        ],
      }
      const response = await context.getWorkspaceDB().put(agent)
      return {
        ...agent,
        _rev: response.rev,
      }
    })
  }

  const getSessionDoc = async (
    agentId: string,
    sessionId: string,
    environment: "development" | "production" = "production"
  ) => {
    return await withEnvironment(environment, async () => {
      return await context
        .getWorkspaceDB()
        .tryGet<AgentLogSessionIndexDoc>(getSessionDocId(agentId, sessionId))
    })
  }

  beforeAll(async () => {
    await config.init("agent-logs")
  })

  beforeEach(async () => {
    await config.newTenant()
    jest.clearAllMocks()
    nock.cleanAll()
    jest.useFakeTimers()
    jest.setSystemTime(new Date("2026-03-09T12:00:00.000Z"))
    mocks.licenses.useUnlimited()
  })

  afterEach(() => {
    jest.useRealTimers()
    nock.cleanAll()
  })

  afterAll(() => {
    config.end()
  })

  it("indexes request/session docs idempotently", async () => {
    jest.useRealTimers()
    let summaryQuery: Record<string, string | string[] | undefined> | undefined
    const summaryScope = mockLiteLLMSummary(
      [
        buildLiteLLMSummaryRow({
          requestId: "req-1",
          sessionId: "slack:chatconvo_1",
          user: logUsers().production,
        }),
      ],
      {
        times: 2,
        onQuery: query => {
          summaryQuery = query
        },
      }
    )

    await withWorkspace(async () => {
      await addSessionLog({
        agentId: "agent-1",
        sessionId: "slack:chatconvo_1",
        requestIds: ["req-1"],
        firstInput: "Hello",
        startedAt: "2026-03-08T09:00:00.000Z",
        completedAt: "2026-03-08T09:00:10.000Z",
      })
      await addSessionLog({
        agentId: "agent-1",
        sessionId: "slack:chatconvo_1",
        requestIds: ["req-1"],
        firstInput: "Hello",
        startedAt: "2026-03-08T09:00:00.000Z",
        completedAt: "2026-03-08T09:00:10.000Z",
      })
    })

    const sessionDoc = await getSessionDoc("agent-1", "slack:chatconvo_1")

    expect(sessionDoc).toEqual(
      expect.objectContaining({
        sessionId: "slack:chatconvo_1",
        operations: 1,
        trigger: "Slack",
        requestIds: JSON.stringify(["req-1"]),
      })
    )
    expect(summaryScope.isDone()).toBe(true)
    expect(summaryQuery?.start_date).toBe("2026-03-08 00:00:00")
    expect(summaryQuery?.end_date).toBe("2026-03-08 23:59:59")
  })

  it("does not index a request belonging to another tenant", async () => {
    jest.useRealTimers()
    const row = buildLiteLLMSummaryRow({
      ...request,
      user: logUsers().otherTenant,
    })
    const summary = mockLiteLLMSummary([row])

    await expect(
      withWorkspace(() =>
        addSessionLog({
          agentId: request.agentId,
          sessionId: request.sessionId,
          requestIds: [request.requestId],
          startedAt: row.startTime,
          completedAt: row.endTime,
        })
      )
    ).rejects.toMatchObject({ status: 404 })
    expect(summary.isDone()).toBe(true)
    expect(
      await getSessionDoc(request.agentId, request.sessionId)
    ).toBeUndefined()
  })

  it("indexes failure-only sessions without a captured request id", async () => {
    jest.useRealTimers()
    const sessionId = "chat-preview:failed-session"
    const row = {
      ...buildLiteLLMSummaryRow({ requestId: "req-failed", sessionId }),
      status: "failure",
    }
    const sessionScope = mockLiteLLMSessionRows([
      row,
      buildLiteLLMSummaryRow({
        requestId: "req-foreign",
        sessionId,
        user: logUsers().otherTenant,
      }),
    ])
    const summaryScope = mockLiteLLMSummary([row])

    await withWorkspace(async () => {
      await addSessionLog({
        agentId: "agent-1",
        sessionId,
        requestIds: [],
        firstInput: "Run release candidate",
        startedAt: "2026-03-08T10:00:00.000Z",
        completedAt: "2026-03-08T10:00:10.000Z",
      })
    })

    expect(await getSessionDoc("agent-1", sessionId)).toEqual(
      expect.objectContaining({
        sessionId,
        operations: 1,
        status: "error",
        requestIds: JSON.stringify(["req-failed"]),
      })
    )
    expect(sessionScope.isDone()).toBe(true)
    expect(summaryScope.isDone()).toBe(true)
  })

  it("returns session detail entries in chronological order", async () => {
    jest.useRealTimers()
    await saveSessionDoc(
      createSessionDoc({
        agentId: "agent-1",
        sessionId: "session-chronological",
        trigger: "Automation",
        startTime: "2026-03-08T10:00:00.000Z",
        lastActivityAt: "2026-03-08T11:00:10.000Z",
        requestIds: JSON.stringify(["req-old", "req-new"]),
        operations: 2,
      })
    )

    const sessionScope = mockLiteLLMSessionRows([
      {
        request_id: "req-new",
        session_id: "session-chronological",
        startTime: "2026-03-08T11:00:00.000Z",
        endTime: "2026-03-08T11:00:10.000Z",
        prompt_tokens: 10,
        completion_tokens: 20,
        spend: 0.01,
        model: "gpt-5",
        end_user: "bb-agent:agent-1",
        status: "success",
      },
      {
        request_id: "req-old",
        session_id: "session-chronological",
        startTime: "2026-03-08T10:00:00.000Z",
        endTime: "2026-03-08T10:00:10.000Z",
        prompt_tokens: 10,
        completion_tokens: 20,
        spend: 0.01,
        model: "gpt-5",
        end_user: "bb-agent:agent-1",
        status: "success",
      },
    ])

    const detail = await withWorkspace(async () => {
      return await fetchSessionDetail(
        "agent-1",
        "session-chronological",
        "production"
      )
    })

    expect(detail?.entries.map(entry => entry.requestId)).toEqual([
      "req-old",
      "req-new",
    ])
    expect(sessionScope.isDone()).toBe(true)
  })

  it("counts only legacy and current workspace rows in a mixed session", async () => {
    jest.useRealTimers()
    const users = logUsers()
    mockLiteLLMSessionRows([
      buildLiteLLMSummaryRow({ requestId: "old", user: users.legacy }),
      buildLiteLLMSummaryRow({ requestId: "new", user: users.production }),
      buildLiteLLMSummaryRow({ requestId: "foreign", user: users.otherTenant }),
      buildLiteLLMSummaryRow({ requestId: "dev", user: users.development }),
    ])

    const detail = await withWorkspace(() =>
      fetchSessionDetail(request.agentId, request.sessionId, "production")
    )
    expect(detail?.operations).toBe(2)
    expect(detail?.entries.map(entry => entry.requestId)).toEqual([
      "old",
      "new",
    ])
  })

  it("selects the requested environment when opening development logs", async () => {
    jest.useRealTimers()
    mockLiteLLMSessionRows([
      buildLiteLLMSummaryRow({ ...request, user: logUsers().development }),
    ])

    const detail = await withWorkspace(() =>
      fetchSessionDetail(request.agentId, request.sessionId, "development")
    )
    expect(detail?.entries).toMatchObject([{ requestId: request.requestId }])
  })

  it.each(["otherTenant", "otherWorkspace"] as const)(
    "hides session rows from %s",
    async source => {
      jest.useRealTimers()
      mockLiteLLMSessionRows([
        buildLiteLLMSummaryRow({ ...request, user: logUsers()[source] }),
      ])
      await expect(
        withWorkspace(() =>
          fetchSessionDetail(request.agentId, request.sessionId, "production")
        )
      ).resolves.toBeNull()
    }
  )

  it("rejects inconsistent request and end-user identities", async () => {
    jest.useRealTimers()
    const users = logUsers()
    mockLiteLLMSessionRows([
      {
        ...buildLiteLLMSummaryRow({ ...request, user: users.otherTenant }),
        proxy_server_request: { user: users.production },
      },
    ])
    await expect(
      withWorkspace(() =>
        fetchSessionDetail(request.agentId, request.sessionId, "production")
      )
    ).resolves.toBeNull()
  })

  it("does not treat a scoped identity as a legacy agent ID", async () => {
    jest.useRealTimers()
    const user = logUsers().otherTenant
    mockLiteLLMSessionRows([buildLiteLLMSummaryRow({ ...request, user })])
    await expect(
      withWorkspace(() =>
        fetchSessionDetail(
          user.slice("bb-agent:".length),
          request.sessionId,
          "production"
        )
      )
    ).resolves.toBeNull()
  })

  it("rejects partially numeric bookmarks when fetching sessions", async () => {
    await expect(
      withWorkspace(async () => {
        return await fetchSessions(
          "agent-1",
          "2026-03-08T00:00:00.000Z",
          "2026-03-08T23:59:59.999Z",
          "123abc"
        )
      })
    ).rejects.toMatchObject({
      status: 400,
      message: "Invalid bookmark query",
    })
  })

  it("calculates the oldest log date from the retention quota", async () => {
    mocks.licenses.setAgentLogsQuota(7)

    await expect(oldestLogDate()).resolves.toBe("2026-03-02T12:00:00.000Z")
  })

  it("treats a missing retention quota as unlimited", async () => {
    const license = cloneDeep(await licensing.cache.getCachedLicense())
    if (license.quotas?.constant) {
      Reflect.deleteProperty(license.quotas.constant, "agentLogRetentionDays")
    }
    mocks.licenses.useLicense(license)

    await expect(oldestLogDate()).resolves.toBe(
      constants.MIN_VALID_DATE.toISOString()
    )
  })

  it("rejects session queries that exceed the maximum scan window", async () => {
    await expect(
      fetchSessions(
        "agent-1",
        "2026-03-08T00:00:00.000Z",
        "2026-03-08T23:59:59.999Z",
        "50",
        100
      )
    ).rejects.toMatchObject({
      status: 400,
      message: "Bookmark query exceeds maximum scan window of 5000 sessions",
    })
  })

  it("rejects invalid environments when fetching session detail", async () => {
    await expect(
      fetchSessionDetail("agent-1", "session-chronological", "staging" as any)
    ).rejects.toMatchObject({
      status: 400,
      message: "Invalid environment query",
    })
  })

  it("treats a zero retention quota as unlimited", async () => {
    mocks.licenses.setAgentLogsQuota(0)

    await expect(oldestLogDate()).resolves.toBe(
      constants.MIN_VALID_DATE.toISOString()
    )
  })

  it("finds expired session docs using lastActivityAt", async () => {
    mocks.licenses.setAgentLogsQuota(7)

    await saveSessionDoc(
      createSessionDoc({
        agentId: "agent-1",
        sessionId: "session-old",
        startTime: "2026-03-01T08:00:00.000Z",
        lastActivityAt: "2026-03-01T08:00:00.000Z",
      })
    )
    await saveSessionDoc(
      createSessionDoc({
        agentId: "agent-1",
        sessionId: "session-new",
        startTime: "2026-03-08T08:00:00.000Z",
        lastActivityAt: "2026-03-08T08:00:00.000Z",
      })
    )

    const expired = await withWorkspace(async () => {
      return await getExpiredSessions()
    })

    expect(expired.map(session => session.sessionId)).toEqual(["session-old"])
  })

  it("clears expired indexed session docs and leaves newer ones", async () => {
    mocks.licenses.setAgentLogsQuota(7)

    await saveSessionDoc(
      createSessionDoc({
        agentId: "agent-1",
        sessionId: "session-old",
        startTime: "2026-03-01T08:00:00.000Z",
        lastActivityAt: "2026-03-01T08:00:00.000Z",
      })
    )
    await saveSessionDoc(
      createSessionDoc({
        agentId: "agent-1",
        sessionId: "session-new",
        startTime: "2026-03-08T08:00:00.000Z",
        lastActivityAt: "2026-03-08T08:00:00.000Z",
      })
    )

    await withWorkspace(async () => {
      await clearOldHistory()
    })

    await expect(
      getSessionDoc("agent-1", "session-old")
    ).resolves.toBeUndefined()
    await expect(getSessionDoc("agent-1", "session-new")).resolves.toEqual(
      expect.objectContaining({
        sessionId: "session-new",
      })
    )
  })

  it("returns only sessions inside the retention window", async () => {
    mocks.licenses.setAgentLogsQuota(7)

    await saveSessionDoc(
      createSessionDoc({
        agentId: "agent-1",
        sessionId: "session-old",
        firstInput: "Old question",
        startTime: "2026-03-01T08:00:00.000Z",
        lastActivityAt: "2026-03-01T08:00:00.000Z",
      })
    )
    await saveSessionDoc(
      createSessionDoc({
        agentId: "agent-1",
        sessionId: "session-new",
        firstInput: "New question",
        startTime: "2026-03-08T08:00:00.000Z",
        lastActivityAt: "2026-03-08T08:00:00.000Z",
        operations: 2,
      })
    )

    const response = await withWorkspace(async () => {
      return await fetchSessions(
        "agent-1",
        "2026-02-20T00:00:00.000Z",
        "2026-03-09T23:59:59.000Z"
      )
    })

    expect(response.sessions).toEqual([
      expect.objectContaining({
        sessionId: "session-new",
        operations: 2,
      }),
    ])
    await expect(
      getSessionDoc("agent-1", "session-old")
    ).resolves.toBeUndefined()
  })

  it("cleans expired sessions in both environments before merging results", async () => {
    mocks.licenses.setAgentLogsQuota(7)

    await saveSessionDoc(
      createSessionDoc({
        agentId: "agent-1",
        sessionId: "session-dev-expired",
        firstInput: "Expired development question",
        startTime: "2026-03-02T12:00:00.000Z",
        lastActivityAt: "2026-03-02T12:00:00.000Z",
      }),
      "development"
    )
    await saveSessionDoc(
      createSessionDoc({
        agentId: "agent-1",
        sessionId: "session-prod-new",
        firstInput: "Fresh production question",
        startTime: "2026-03-08T08:00:00.000Z",
        lastActivityAt: "2026-03-08T08:00:00.000Z",
      })
    )

    const response = await withWorkspace(async () => {
      return await fetchSessions(
        "agent-1",
        "2026-02-20T00:00:00.000Z",
        "2026-03-09T23:59:59.000Z"
      )
    })

    expect(response.sessions).toEqual([
      expect.objectContaining({
        sessionId: "session-prod-new",
        environment: "production",
      }),
    ])
    await expect(
      getSessionDoc("agent-1", "session-dev-expired", "development")
    ).resolves.toBeUndefined()
  })

  describe("action ownership", () => {
    type User = keyof ReturnType<typeof logUsers>

    async function readAction({
      summary,
      payload,
    }: {
      summary: User
      payload: User
    }) {
      jest.useRealTimers()
      await saveAgent(request.agentId)
      const users = logUsers()
      mockLiteLLMSummary([
        buildLiteLLMSummaryRow({ ...request, user: users[summary] }),
      ])
      mockLiteLLMPayload(
        request.requestId,
        buildLiteLLMPayload({ user: users[payload] })
      )
      return withWorkspace(() => fetchRequestDetail(request))
    }

    it.each([
      ["production", "otherAgent"],
      ["production", "legacy"],
      ["legacy", "otherTenant"],
      ["production", "development"],
    ] as const)(
      "rejects a %s summary with a %s payload",
      async (summary, payload) => {
        await expect(readAction({ summary, payload })).rejects.toMatchObject({
          status: 404,
          message: "Agent log detail not found",
        })
      }
    )

    it.each([
      ["production", "production"],
      ["development", "development"],
      ["production", "omitted"],
    ] as const)(
      "reads %s actions with a %s payload user",
      async (summary, payload) => {
        await expect(readAction({ summary, payload })).resolves.toMatchObject({
          requestId: request.requestId,
          response: "ok",
        })
      }
    )
  })

  it("returns request detail using the real agent lookup path", async () => {
    jest.useRealTimers()
    await saveAgent("agent-1")
    const summaryScope = mockLiteLLMSummary([
      buildLiteLLMSummaryRow({ requestId: "req-1" }),
    ])
    const payloadScope = mockLiteLLMPayload(
      "req-1",
      buildLiteLLMPayload({ requestId: "req-1" })
    )

    const detail = await withWorkspace(async () => {
      return await fetchRequestDetail({
        agentId: "agent-1",
        sessionId: "session-1",
        requestId: "req-1",
      })
    })

    expect(detail).toEqual(
      expect.objectContaining({
        requestId: "req-1",
        model: "gpt-5",
        messages: [
          {
            role: "user",
            content: "Question",
          },
        ],
        response: "ok",
        inputTokens: 10,
        outputTokens: 20,
        spend: 0.01,
        inputToolCalls: [],
        toolCalls: [],
        toolResults: [],
      })
    )
    expect(summaryScope.isDone()).toBe(true)
    expect(payloadScope.isDone()).toBe(true)
  })

  it("accepts request detail when LiteLLM summary ownership matches the agent", async () => {
    jest.useRealTimers()
    await saveAgent("agent-1")
    const summaryScope = mockLiteLLMSummary([
      buildLiteLLMSummaryRow({
        requestId: "req-1",
        user: "bb-agent:agent-1",
      }),
    ])
    const payloadScope = mockLiteLLMPayload(
      "req-1",
      buildLiteLLMPayload({
        requestId: "req-1",
        user: "",
      })
    )

    await expect(
      withWorkspace(async () => {
        return await fetchRequestDetail({
          agentId: "agent-1",
          sessionId: "session-1",
          requestId: "req-1",
        })
      })
    ).resolves.toEqual(
      expect.objectContaining({
        requestId: "req-1",
        response: "ok",
      })
    )
    expect(summaryScope.isDone()).toBe(true)
    expect(payloadScope.isDone()).toBe(true)
  })

  it.each([
    ["missing", () => []],
    [
      "another tenant",
      () => [
        buildLiteLLMSummaryRow({ ...request, user: logUsers().otherTenant }),
      ],
    ],
    ["another request", () => [buildLiteLLMSummaryRow({ requestId: "req-2" })]],
    [
      "another session",
      () => [buildLiteLLMSummaryRow({ ...request, sessionId: "session-2" })],
    ],
  ] as const)(
    "skips the payload for an invalid summary (%s)",
    async (_, rows) => {
      jest.useRealTimers()
      await saveAgent(request.agentId)
      const summaryScope = mockLiteLLMSummary(rows())
      const payloadScope = mockLiteLLMPayload(
        request.requestId,
        buildLiteLLMPayload({})
      )

      await expect(
        withWorkspace(() => fetchRequestDetail(request))
      ).rejects.toMatchObject({
        status: 404,
        message: "Agent log detail not found",
      })
      expect(summaryScope.isDone()).toBe(true)
      expect(payloadScope.isDone()).toBe(false)
    }
  )

  it("returns not found when LiteLLM does not return request detail", async () => {
    jest.useRealTimers()
    const summaryScope = mockLiteLLMSummary([
      buildLiteLLMSummaryRow({ requestId: "req-missing" }),
    ])
    const payloadScope = mockLiteLLMPayload("req-missing", null)

    await expect(
      withWorkspace(async () => {
        return await fetchRequestDetail({
          agentId: "agent-1",
          sessionId: "session-1",
          requestId: "req-missing",
        })
      })
    ).rejects.toMatchObject({
      status: 404,
      message: "Agent log detail not found",
    })
    expect(summaryScope.isDone()).toBe(true)
    expect(payloadScope.isDone()).toBe(true)
  })

  it("returns live session detail when the index doc has been deleted", async () => {
    jest.useRealTimers()
    const sessionScope = mockLiteLLMSessionRows([
      {
        request_id: "req-live",
        session_id: "session-live",
        startTime: "2026-03-08T11:00:00.000Z",
        endTime: "2026-03-08T11:00:10.000Z",
        prompt_tokens: 10,
        completion_tokens: 20,
        spend: 0.01,
        model: "gpt-5",
        end_user: "bb-agent:agent-1",
        status: "success",
      },
    ])

    const detail = await withWorkspace(async () => {
      return await fetchSessionDetail("agent-1", "session-live", "production")
    })

    expect(detail).toEqual(
      expect.objectContaining({
        sessionId: "session-live",
        operations: 1,
        entries: [
          expect.objectContaining({
            requestId: "req-live",
          }),
        ],
      })
    )
    expect(sessionScope.isDone()).toBe(true)
  })

  it("returns null when no session rows exist", async () => {
    jest.useRealTimers()
    mockLiteLLMSessionRows([])
    await expect(
      withWorkspace(() =>
        fetchSessionDetail(request.agentId, request.sessionId, "production")
      )
    ).resolves.toBeNull()
  })

  it("exports session details using the existing session summaries", async () => {
    jest.useRealTimers()
    await saveAgent("agent-1")
    const sessionScope = mockLiteLLMSessionRows([
      {
        request_id: "req-1",
        session_id: "session-1",
        startTime: "2026-03-08T11:00:00.000Z",
        endTime: "2026-03-08T11:00:10.000Z",
        prompt_tokens: 10,
        completion_tokens: 20,
        spend: 0.01,
        model: "gpt-5",
        end_user: logUsers().production,
        status: "success",
      },
    ])
    const payloadScope = mockLiteLLMPayload(
      "req-1",
      buildLiteLLMPayload({ requestId: "req-1", user: logUsers().production })
    )

    const result = await withWorkspace(async () => {
      return await exportSession("agent-1", "session-1", "production")
    })

    expect(result).toEqual({
      session: expect.not.objectContaining({ entries: expect.anything() }),
      actions: [
        expect.objectContaining({
          entry: expect.objectContaining({ requestId: "req-1" }),
          detail: expect.objectContaining({ requestId: "req-1" }),
        }),
      ],
    })
    expect(sessionScope.isDone()).toBe(true)
    expect(payloadScope.isDone()).toBe(true)
  })

  it("exports legacy rows without a local index or payload user", async () => {
    jest.useRealTimers()
    await saveAgent(request.agentId)
    mockLiteLLMSessionRows([buildLiteLLMSummaryRow(request)])
    mockLiteLLMPayload(request.requestId, buildLiteLLMPayload({ user: "" }))

    const result = await withWorkspace(() =>
      exportSession(request.agentId, request.sessionId, "production")
    )
    expect(result?.actions).toMatchObject([
      { detail: { requestId: request.requestId, response: "ok" } },
    ])
  })

  it.each([
    ["otherTenant", "session-1"],
    ["production", "session-2"],
  ] as const)(
    "excludes %s rows for %s from exports",
    async (source, sessionId) => {
      jest.useRealTimers()
      await saveAgent(request.agentId)
      mockLiteLLMSessionRows([
        buildLiteLLMSummaryRow({
          ...request,
          sessionId,
          user: logUsers()[source],
        }),
      ])
      await expect(
        withWorkspace(() =>
          exportSession(request.agentId, request.sessionId, "production")
        )
      ).resolves.toBeNull()
    }
  )

  it("returns null when exporting a missing session", async () => {
    jest.useRealTimers()
    const sessionScope = mockLiteLLMSessionRows([])

    await expect(
      withWorkspace(async () => {
        return await exportSession("agent-1", "session-missing", "production")
      })
    ).resolves.toBeNull()
    expect(sessionScope.isDone()).toBe(true)
  })
})
