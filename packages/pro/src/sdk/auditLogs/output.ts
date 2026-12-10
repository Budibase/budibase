import dgram from "dgram"
import dns from "dns"
import net from "net"
import os from "os"
import { env, logging } from "@budibase/backend-core"
import { AuditLogDoc } from "@budibase/types"

const SYSLOG_SEVERITY_INFO = 6
const SYSLOG_FACILITIES = new Map<string, number>([
  ["kern", 0],
  ["user", 1],
  ["mail", 2],
  ["daemon", 3],
  ["auth", 4],
  ["syslog", 5],
  ["lpr", 6],
  ["news", 7],
  ["uucp", 8],
  ["cron", 9],
  ["authpriv", 10],
  ["ftp", 11],
  ["local0", 16],
  ["local1", 17],
  ["local2", 18],
  ["local3", 19],
  ["local4", 20],
  ["local5", 21],
  ["local6", 22],
  ["local7", 23],
])

const udpSockets = new Map<number, dgram.Socket>()
let tcpSocket: net.Socket | undefined

// env values of "0" or "false" are converted to the number 0 by backend-core
function envValue(value: string | number | undefined) {
  return `${value ?? ""}`.toLowerCase()
}

function syslogFacility(): number {
  const facility = envValue(env.AUDIT_LOG_SYSLOG_FACILITY)
  const code = SYSLOG_FACILITIES.get(facility)
  if (code === undefined) {
    throw new Error(`Invalid AUDIT_LOG_SYSLOG_FACILITY "${facility}"`)
  }
  return code
}

function syslogPort(): number {
  const value = envValue(env.AUDIT_LOG_SYSLOG_PORT)
  const port = Number(value)
  if (!/^\d+$/.test(value) || port < 1 || port > 65535) {
    throw new Error(`Invalid AUDIT_LOG_SYSLOG_PORT "${value}"`)
  }
  return port
}

// RFC 5424 message
function syslogMessage(doc: AuditLogDoc, json: string) {
  const pri = syslogFacility() * 8 + SYSLOG_SEVERITY_INFO
  return `<${pri}>1 ${doc.timestamp} ${os.hostname()} budibase ${process.pid} audit - ${json}`
}

function udpSocket(family: number) {
  let socket = udpSockets.get(family)
  if (!socket) {
    const created = dgram.createSocket(family === 6 ? "udp6" : "udp4")
    created.unref()
    created.on("error", err => {
      logging.logAlert("Audit log syslog UDP error", err)
      created.close()
      if (udpSockets.get(family) === created) {
        udpSockets.delete(family)
      }
    })
    udpSockets.set(family, created)
    socket = created
  }
  return socket
}

function sendUdp(message: string, port: number) {
  const host = env.AUDIT_LOG_SYSLOG_HOST
  // prefer IPv4 so "localhost" keeps resolving to 127.0.0.1, fall back to IPv6
  dns.lookup(host, { all: true }, (err, addresses) => {
    if (err) {
      logging.logAlert("Failed to resolve audit log syslog host", err)
      return
    }
    try {
      const target = addresses.find(a => a.family === 4) || addresses[0]
      udpSocket(target.family).send(message, port, target.address, err => {
        if (err) {
          logging.logAlert("Failed to send audit log to syslog", err)
        }
      })
    } catch (err) {
      logging.logAlert("Failed to send audit log to syslog", err)
    }
  })
}

function sendTcp(message: string, port: number) {
  if (!tcpSocket || tcpSocket.destroyed) {
    const socket = net.createConnection({
      host: env.AUDIT_LOG_SYSLOG_HOST,
      port,
    })
    socket.unref()
    socket.on("error", err => {
      logging.logAlert("Audit log syslog TCP error", err)
      socket.destroy()
      if (tcpSocket === socket) {
        tcpSocket = undefined
      }
    })
    tcpSocket = socket
  }
  // newline framing (RFC 6587 non-transparent framing)
  tcpSocket.write(`${message}\n`)
}

export function output(doc: AuditLogDoc) {
  const target = env.AUDIT_LOG_OUTPUT && envValue(env.AUDIT_LOG_OUTPUT)
  if (!target) {
    return
  }
  try {
    const json = JSON.stringify(doc)
    switch (target) {
      case "stdout":
        process.stdout.write(`${json}\n`)
        break
      case "stderr":
        process.stderr.write(`${json}\n`)
        break
      case "syslog": {
        const message = syslogMessage(doc, json)
        const port = syslogPort()
        const protocol = envValue(env.AUDIT_LOG_SYSLOG_PROTOCOL)
        if (protocol === "tcp") {
          sendTcp(message, port)
        } else if (protocol === "udp") {
          sendUdp(message, port)
        } else {
          throw new Error(`Invalid AUDIT_LOG_SYSLOG_PROTOCOL "${protocol}"`)
        }
        break
      }
      default:
        throw new Error(`Invalid AUDIT_LOG_OUTPUT "${target}"`)
    }
  } catch (err) {
    logging.logAlert("Failed to output audit log", err)
  }
}
