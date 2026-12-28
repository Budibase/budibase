import { IncomingHttpHeaders, IncomingMessage } from "http"
import { Socket } from "net"
import { isTrustedSocketOrigin } from "./websocket"

const requestWithHeaders = (headers: IncomingHttpHeaders) => {
  const request = new IncomingMessage(new Socket())
  request.headers = headers
  return request
}

describe("Socket.IO origin validation", () => {
  it.each([
    {
      name: "same-origin HTTP",
      headers: { host: "localhost:10000", origin: "http://localhost:10000" },
      trusted: true,
    },
    {
      name: "same-origin HTTPS through a proxy",
      headers: {
        host: "server.internal:4001",
        "x-forwarded-host": "tenant.budibase.app",
        "x-forwarded-proto": "https",
        origin: "https://tenant.budibase.app",
      },
      trusted: true,
    },
    {
      name: "sibling tenant origin",
      headers: {
        host: "victim.budibase.app",
        "x-forwarded-proto": "https",
        origin: "https://attacker.budibase.app",
      },
      trusted: false,
    },
    {
      name: "unrelated origin",
      headers: {
        host: "victim.budibase.app",
        "x-forwarded-proto": "https",
        origin: "https://example.com",
      },
      trusted: false,
    },
    {
      name: "missing origin",
      headers: { host: "victim.budibase.app" },
      trusted: false,
    },
    {
      name: "null origin",
      headers: { host: "victim.budibase.app", origin: "null" },
      trusted: false,
    },
    {
      name: "scheme mismatch",
      headers: {
        host: "victim.budibase.app",
        "x-forwarded-proto": "https",
        origin: "http://victim.budibase.app",
      },
      trusted: false,
    },
    {
      name: "ambiguous forwarded host",
      headers: {
        host: "victim.budibase.app",
        "x-forwarded-host": "victim.budibase.app, example.com",
        "x-forwarded-proto": "https",
        origin: "https://victim.budibase.app",
      },
      trusted: false,
    },
  ])("accepts $name only when trusted", ({ headers, trusted }) => {
    expect(isTrustedSocketOrigin(requestWithHeaders(headers))).toBe(trusted)
  })
})
