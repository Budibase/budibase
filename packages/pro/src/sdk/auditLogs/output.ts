import dgram from "dgram"
import net from "net"
import os from "os"
import { env, logging } from "@budibase/backend-core"
import { AuditLogDoc } from "@budibase/types"

const SYSLOG_SEVERITY_INFO = 6
const SYSLOG_FACILITIES: Record<string, number> = {
  user: 1,
  auth: 4,
  authpriv: 10,
  local0: 16,
  local1: 17,
  local2: 18,
  local3: 19,
  local4: 20,
  local5: 21,
  local6: 22,
  local7: 23,
}

let udpSocket: dgram.Socket | undefined
let tcpSocket: net.Socket | undefined

// env values of "0" or "false" are converted to the number 0 by backend-core
function envValue(value: string | number | undefined) {
  return `${value ?? ""}`.toLowerCase()
}

function syslogFacility(): number {
  const facility = envValue(env.AUDIT_LOG_SYSLOG_FACILITY)
  if (facility in SYSLOG_FACILITIES) {
    return SYSLOG_FACILITIES[facility]
  }
  const num = Number(facility)
  if (/^\d+$/.test(facility) && num <= 23) {
    return num
  }
  throw new Error(`Invalid AUDIT_LOG_SYSLOG_FACILITY "${facility}"`)
}

// RFC 5424 message
function syslogMessage(doc: AuditLogDoc, json: string) {
  const pri = syslogFacility() * 8 + SYSLOG_SEVERITY_INFO
  return `<${pri}>1 ${doc.timestamp} ${os.hostname()} budibase ${process.pid} audit - ${json}`
}

function sendUdp(message: string) {
  if (!udpSocket) {
    const socket = dgram.createSocket(
      net.isIPv6(env.AUDIT_LOG_SYSLOG_HOST) ? "udp6" : "udp4"
    )
    socket.unref()
    socket.on("error", err => {
      logging.logAlert("Audit log syslog UDP error", err)
      socket.close()
      if (udpSocket === socket) {
        udpSocket = undefined
      }
    })
    udpSocket = socket
  }
  udpSocket.send(
    message,
    parseInt(env.AUDIT_LOG_SYSLOG_PORT),
    env.AUDIT_LOG_SYSLOG_HOST,
    err => {
      if (err) {
        logging.logAlert("Failed to send audit log to syslog", err)
      }
    }
  )
}

function sendTcp(message: string) {
  if (!tcpSocket || tcpSocket.destroyed) {
    const socket = net.createConnection({
      host: env.AUDIT_LOG_SYSLOG_HOST,
      port: parseInt(env.AUDIT_LOG_SYSLOG_PORT),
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
        const protocol = envValue(env.AUDIT_LOG_SYSLOG_PROTOCOL)
        if (protocol === "tcp") {
          sendTcp(message)
        } else if (protocol === "udp") {
          sendUdp(message)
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
