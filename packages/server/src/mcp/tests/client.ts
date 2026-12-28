import type TestConfiguration from "../../tests/utilities/TestConfiguration"

interface ToolCall {
  credential?: string
  workspaceId?: string
  name: string
  args?: Record<string, unknown>
}

export type McpTestClient = Awaited<ReturnType<typeof createMcpClient>>

export const createMcpClient = async (config: TestConfiguration) => {
  const request = config.getRequest()!
  const apiKey = await config.generateApiKey()
  const post = ({
    workspaceId = config.getDevWorkspaceId(),
    credential = apiKey,
    method = "tools/list",
    params = {},
  } = {}) =>
    request
      .post(`/mcp/${workspaceId}`)
      .set("Host", config.tenantHost())
      .set("Authorization", `Bearer ${credential}`)
      .set("Accept", "application/json, text/event-stream")
      .send({ jsonrpc: "2.0", id: 1, method, params })

  const toolRequest = ({
    name,
    args = {},
    credential,
    workspaceId,
  }: ToolCall) =>
    post({
      credential,
      workspaceId,
      method: "tools/call",
      params: { name, arguments: args },
    })

  const callTool = async (input: ToolCall) => {
    const { body } = await toolRequest(input).expect(200)
    expect(body.result.isError).not.toBe(true)
    expect(body.result.structuredContent).toEqual(
      JSON.parse(body.result.content[0].text)
    )
    return body.result.structuredContent
  }

  return { post, toolRequest, callTool }
}
