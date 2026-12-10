import dns from "dns"
import net from "net"
import { promisify } from "util"
import { Address6 } from "ip-address"
import {
  getTenantId,
  isMultiTenant,
  isTenantIdSet,
} from "../context/mainContext"
import env from "../environment"

const DEFAULT_BLACKLIST = [
  "127.0.0.0/8",
  "10.0.0.0/8",
  "172.16.0.0/12",
  "192.168.0.0/16",
  "100.64.0.0/10",
  "169.254.0.0/16",
  "0.0.0.0/8",
  "::1/128",
  "2001::/32",
  "64:ff9b:1::/48",
  "fc00::/7",
  "fe80::/10",
] as const

let blackList: net.BlockList | undefined
const performLookup = promisify(dns.lookup)
const ipv4CompatiblePrefix = new Address6("::/96")
const nat64Prefix = new Address6("64:ff9b::/96")

function shouldApplyDefaultBlacklist() {
  // Self-hosted BLACKLIST_IPS explicitly replaces the defaults; an empty value disables them.
  return !(env.SELF_HOSTED && env.BLACKLIST_IPS !== undefined)
}

function normalizeIp(ip: string) {
  if (!net.isIPv6(ip)) {
    return ip
  }
  const address = new Address6(ip)
  return address.correctForm() + address.zone
}

function getTenantAllowlist(): Set<string> | undefined {
  const allowlist = env.BLACKLIST_IPS_TENANT_ALLOWLIST
  if (env.SELF_HOSTED || !allowlist || !isMultiTenant() || !isTenantIdSet()) {
    return
  }

  // Entries are tenant:ip[,ip], separated by semicolons.
  const prefix = `${getTenantId()}:`
  return new Set(
    allowlist
      .split(";")
      .map(entry => entry.trim())
      .filter(entry => entry.startsWith(prefix))
      .flatMap(entry => entry.slice(prefix.length).split(","))
      .map(ip => ip.trim())
      .filter(ip => net.isIP(ip))
      .map(normalizeIp)
  )
}

function getIpVersion(address: string): "ipv4" | "ipv6" {
  return net.isIP(address) === 6 ? "ipv6" : "ipv4"
}

function extractEmbeddedIPv4(address: string): string | null {
  if (net.isIP(address) !== 6) {
    return null
  }

  const ipv6 = new Address6(address)

  if (ipv6.isInSubnet(ipv4CompatiblePrefix) || ipv6.isInSubnet(nat64Prefix)) {
    return ipv6.to4().correctForm()
  }

  if (ipv6.is6to4()) {
    return ipv6.inspect6to4().gateway
  }

  return null
}

function getMaxPrefixLength(address: string): number | null {
  const ipVersion = net.isIP(address)
  if (ipVersion === 4) {
    return 32
  }
  if (ipVersion === 6) {
    return 128
  }
  return null
}

function getValidSubnetPrefix(address: string, prefix: string): number | null {
  if (!/^\d+$/.test(prefix)) {
    return null
  }

  const parsedPrefix = Number.parseInt(prefix, 10)
  const maxPrefixLength = getMaxPrefixLength(address)
  if (maxPrefixLength == null || parsedPrefix > maxPrefixLength) {
    return null
  }

  return parsedPrefix
}

function parseAddress(address: string) {
  if (net.isIP(address)) {
    return address
  }
  if (!/^https?:\/\//.test(address)) {
    address = `https://${address}`
  }
  return new URL(address).hostname.replace(/^\[|\]$/g, "")
}

async function lookup(address: string): Promise<string[]> {
  address = parseAddress(address)
  const addresses = await performLookup(address, {
    all: true,
  })
  return addresses.map(addr => addr.address)
}

export async function resolveAddress(address: string): Promise<string[]> {
  if (!net.isIP(address)) {
    return lookup(address)
  }
  return [address]
}

function addEntryToBlacklist(blockList: net.BlockList, entry: string) {
  const trimmed = entry.trim()
  if (!trimmed) {
    return
  }

  const segments = trimmed.split("/")
  if (segments.length > 2) {
    console.log(`Ignoring invalid blacklist entry: ${trimmed}`)
    return
  }

  const [ip, prefix] = segments
  const parsedIp = net.isIP(ip)
  if (segments.length === 2) {
    const parsedPrefix = getValidSubnetPrefix(ip, prefix)
    if (parsedIp && parsedPrefix !== null) {
      blockList.addSubnet(ip, parsedPrefix, getIpVersion(ip))
      return
    }

    console.log(`Ignoring invalid blacklist entry: ${trimmed}`)
    return
  }

  if (parsedIp) {
    blockList.addAddress(ip, getIpVersion(ip))
  }
}

export async function refreshBlacklist() {
  const next = new net.BlockList()
  if (shouldApplyDefaultBlacklist()) {
    for (const entry of DEFAULT_BLACKLIST) {
      addEntryToBlacklist(next, entry)
    }
  }

  const configuredBlacklist = env.BLACKLIST_IPS?.split(",") || []
  for (const entry of configuredBlacklist) {
    const trimmed = entry.trim()
    if (!trimmed) {
      continue
    }

    const [ip] = trimmed.split("/")
    if (net.isIP(ip)) {
      addEntryToBlacklist(next, trimmed)
      continue
    }

    const addresses = await lookup(trimmed)
    for (const address of addresses) {
      addEntryToBlacklist(next, address)
    }
  }

  blackList = next
}

export async function isBlacklisted(address: string): Promise<boolean> {
  if (!blackList) {
    await refreshBlacklist()
  }

  const allowlist = getTenantAllowlist()
  let ips: string[]
  try {
    ips = await resolveAddress(address)
  } catch (e) {
    if (e instanceof TypeError) {
      console.error("Black list error: could not parse address: ", address)
      return true
    }
    return shouldApplyDefaultBlacklist()
  }
  return ips.some(ip => {
    if (allowlist?.has(normalizeIp(ip))) {
      return false
    }

    const embeddedIPv4 = extractEmbeddedIPv4(ip)
    if (embeddedIPv4 && blackList!.check(embeddedIPv4, "ipv4")) {
      return true
    }

    return blackList!.check(ip, getIpVersion(ip))
  })
}
