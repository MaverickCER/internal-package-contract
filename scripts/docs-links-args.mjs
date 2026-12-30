// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The options `check-docs-links.mjs` gives linkinator, and the allowlist every request it makes must pass, kept apart
// so a test owns them. The crawl is the caller's; the rest lowers concurrency, retries errors with jitter, sets a
// timeout and names how redirects are handled. Without them, a document with many github.com links is rate limited
// into "not evaluated". Linkinator's default concurrency is high, and it retries only a 429 that carries a
// `retry-after` header. Redirects are followed on purpose and named, not left to the tool's default: a link whose page
// moved still reaches a page, which is what a reader needs. No header or credential is sent; every link is public.
//
// A document is untrusted input: a pull request can add any URL to it, and CI then requests it. So linkinator asks
// only the local server it starts for the crawl, and https URLs on the default port whose host is a domain name
// outside the private and special-use names. An IP address, `localhost`, `.local`, `.internal`, `.home.arpa`, a
// single-label name, another scheme or another port is not requested, and neither is a redirect to one: linkinator
// checks each redirect target against the same rule before it follows it. A name that resolves to a private or
// special-use address is not requested either. The check names what it did not request.
//
// Linkinator makes its own requests, so it holds each host to the guard's default limit (scripts/network-guard.mjs):
// no more requests in flight than that limit's `maxConcurrent`, whatever the hosts, and the guard's time limit. A link
// the caller already found reachable today (`isKnownGood`) is not requested again.
//
// The name is resolved here and again when linkinator connects, so a DNS server that answers differently the second
// time (DNS rebinding) is not stopped; the rule narrows what a document can reach, it is not a network firewall.

import { lookup as dnsLookup } from "node:dns/promises"
import { BlockList } from "node:net"
import { DEFAULT_TIMEOUT_MS, HOST_LIMITS } from "./network-guard.mjs"

/** Addresses no public web page has (IANA special-purpose registries); IPv4-mapped IPv6 is checked as IPv4. */
const SPECIAL_ADDRESSES = new BlockList()
for (const [network, prefix] of /** @type {const} */ ([
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
])) {
  SPECIAL_ADDRESSES.addSubnet(network, prefix, "ipv4")
}
for (const [network, prefix] of /** @type {const} */ ([
  ["::", 128],
  ["::1", 128],
  ["64:ff9b::", 96],
  ["100::", 64],
  ["2001:db8::", 32],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
])) {
  SPECIAL_ADDRESSES.addSubnet(network, prefix, "ipv6")
}

/**
 * @param {string} address - an IPv4 or IPv6 address.
 * @param {4 | 6} family
 * @returns {boolean} whether it is private, loopback, link-local, documentation, multicast or otherwise special.
 */
export function getIsSpecialAddress(address, family) {
  return SPECIAL_ADDRESSES.check(address, family === 6 ? "ipv6" : "ipv4")
}

/** Name suffixes that never reach a public host: RFC 2606, 6761, 6762 and 8375, ICANN's `.internal`, and `.lan`. */
const PRIVATE_SUFFIXES = Object.freeze([
  ".localhost",
  ".local",
  ".internal",
  ".home.arpa",
  ".lan",
  ".test",
  ".invalid",
  ".example",
])

/**
 * Whether linkinator may request `href`.
 * @param {string} href - the absolute URL linkinator is about to request.
 * @param {string} localOrigin - the origin of the server linkinator starts for the crawl, e.g. `http://127.0.0.1:4000`.
 * @returns {boolean} true for the local server, or an https URL on the default port of a public domain name.
 */
export function getIsAllowedRequest(href, localOrigin) {
  let url
  try {
    url = new URL(href)
  } catch {
    return false
  }
  if (url.origin === localOrigin) return true
  if (url.protocol !== "https:" || url.port !== "" || url.username !== "" || url.password !== "")
    return false
  const host = url.hostname.toLowerCase().replace(/\.$/u, "")
  // An IPv4 literal is all digits and dots, and is not a domain name. A name with no dot is not public: that covers
  // localhost and an IPv6 literal, which URL parsing writes in hex with no dot ("[::ffff:102:304]").
  if (/^[\d.]+$/u.test(host) || !host.includes(".")) return false
  return !PRIVATE_SUFFIXES.some((suffix) => host.endsWith(suffix))
}

/**
 * @param {{ path: string, recurse: boolean, markdown?: boolean }} crawl - what to crawl.
 * @param {number} port - the port of the local server linkinator starts, which the allowlist lets through.
 * @param {(href: string) => void} refused - told of each URL the allowlist keeps linkinator from requesting.
 * @param {(host: string) => Promise<readonly { address: string, family: number }[]>} [resolve] - every address a
 *   name resolves to; a test seam.
 * @param {(href: string) => boolean} [isKnownGood] - whether a link was found reachable earlier today; without it, no
 *   link counts as known good.
 * @param {(href: string) => boolean} [isAnsweredLocally] - whether the local tree answers a link (one to the
 *   package's own repository or Pages site), so it is not requested; without it, every link is requested.
 * @returns {import("linkinator").CheckOptions} the full options.
 */
export function getLinkinatorOptions(
  crawl,
  port,
  refused,
  resolve = (host) => dnsLookup(host, { all: true }),
  isKnownGood,
  isAnsweredLocally,
) {
  const localOrigin = `http://127.0.0.1:${String(port)}`
  // On the built site, a #fragment must name an element of the page it points at: GitHub and TypeDoc make heading ids
  // differently, so a link written for one is dead on the other. Only the local server's pages are read for ids,
  // since another site's ids are often made by script (GitHub's line anchors). The README crawl renders Markdown with
  // linkinator's own heading ids, which differ from GitHub's, so it reads none.
  const fragments =
    crawl.markdown === true
      ? {}
      : {
          checkFragments: true,
          fragmentsToSkip: async (_fragment, url) => {
            try {
              return new URL(url).origin !== localOrigin
            } catch {
              return true
            }
          },
        }
  return {
    ...crawl,
    ...fragments,
    port,
    concurrency: HOST_LIMITS["*"].maxConcurrent,
    retry: true,
    retryErrors: true,
    retryErrorsCount: 3,
    retryErrorsJitter: 2000,
    timeout: DEFAULT_TIMEOUT_MS,
    redirects: "allow",
    linksToSkip: async (href) => {
      // linkinator itself skips a scheme other than http and https (mailto:, tel:) without a request.
      if (!/^https?:/iu.test(href)) return true
      if (!getIsAllowedRequest(href, localOrigin)) {
        refused(href)
        return true
      }
      if (new URL(href).origin === localOrigin) return false
      if (isAnsweredLocally !== undefined && isAnsweredLocally(href)) return true
      if (isKnownGood !== undefined && isKnownGood(href)) return true
      let addresses
      try {
        addresses = await resolve(new URL(href).hostname)
      } catch {
        // A name that does not resolve cannot be reached; linkinator requests it and reports it unreachable.
        return false
      }
      if (
        addresses.some(({ address, family }) => getIsSpecialAddress(address, family === 6 ? 6 : 4))
      ) {
        refused(href)
        return true
      }
      return false
    },
  }
}
