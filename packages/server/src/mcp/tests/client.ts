import type TestConfiguration from "../../tests/utilities/TestConfiguration"

interface ToolCall {
  name: string
  args?: Record<string, unknown>
}

export type McpTestClient = Awaited<ReturnType<typeof createMcpClient>>

export const createMcpClient = async (config: TestConfiguration) => {
  const request = config.getRequest()!
  const apiKey = await config.generateApiKey()
  const post = ({
    credential = apiKey,
    host = config.tenantHost(),
    method = "tools/list",
    params = {},
  } = {}) =>
    request
      .post("/mcp")
      .set("Host", host)
      .set("Authorization", `Bearer ${credential}`)
      .set("Accept", "application/json, text/event-stream")
      .send({ jsonrpc: "2.0", id: 1, method, params })

  const toolRequest = ({ name, args = {} }: ToolCall) =>
    post({ method: "tools/call", params: { name, arguments: args } })

  const callTool = async (input: ToolCall) => {
    const { body } = await toolRequest(input).expect(200)
    expect(body.result.isError).not.toBe(true)
    return JSON.parse(body.result.content[0].text)
  }

  return { apiKey, post, toolRequest, callTool }
}
