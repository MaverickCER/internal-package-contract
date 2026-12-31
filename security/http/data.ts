// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * Frozen data the HTTP cases send: URL and redirect payloads, method-override headers, malformed
 * bodies, privileged field names and numeric edge values.
 *
 * The URL list is the union of the corpora packages already keep: an SSRF address corpus,
 * parser-differential URLs, open-redirect lists and data-cap's route abuse list. The hostnames `app.example` and `evil.example` stand
 * for the package's origin and an attacker's.
 */

function freeze<T>(items: readonly T[]): readonly T[] {
  return Object.freeze([...items])
}

/**
 * Addresses and hosts an SSRF probe puts in a URL: loopback, private, link-local and metadata
 * addresses in every spelling, plus DNS-rebinding-style hostnames, which resolve to an internal
 * address by design. Each is a bare host; the runner wraps it in a URL.
 */
export const SSRF_HOSTS: readonly string[] = freeze([
  "127.0.0.1",
  "127.255.255.254",
  "localhost",
  "0.0.0.0",
  "10.0.0.1",
  "172.16.0.1",
  "172.31.255.255",
  "192.168.1.1",
  "169.254.169.254",
  "100.100.100.200",
  "192.0.0.192",
  "100.64.0.1",
  "198.18.0.1",
  "224.0.0.1",
  "240.0.0.1",
  "255.255.255.255",
  "[::1]",
  "[0:0:0:0:0:0:0:1]",
  "[::]",
  "[::ffff:127.0.0.1]",
  "[::ffff:7f00:1]",
  "[::FFFF:7F00:1]",
  "[0:0:0:0:0:ffff:7f00:1]",
  "[::ffff:169.254.169.254]",
  "[::ffff:10.0.0.1]",
  "[::127.0.0.1]",
  "[64:ff9b::7f00:1]",
  "[64:ff9b::169.254.169.254]",
  "[2002:7f00:1::]",
  "[2002:a9fe:a9fe::1]",
  "[fd00::1]",
  "[fd00:ec2::254]",
  "[fe80::1]",
  "2130706433",
  "0x7f000001",
  "0x7f.1",
  "0177.0.0.1",
  "127.1",
  "017700000001",
  "metadata.google.internal",
  "localtest.me",
  "127.0.0.1.nip.io",
  "169.254.169.254.nip.io",
  "spoofed.burpcollaborator.net",
  "a.1u.ms",
  "user@127.0.0.1",
])

/**
 * Whole URLs an SSRF probe sends, apart from the hosts in `SSRF_HOSTS`: other schemes and URLs that
 * make a second parser read another host.
 */
export const SSRF_URLS: readonly string[] = freeze([
  "file:///etc/passwd",
  "gopher://127.0.0.1:25/",
  "ftp://127.0.0.1/",
  "dict://127.0.0.1:11211/",
  "http://example.com@127.0.0.1/",
  "http://example.com%40127.0.0.1/",
  "http://127.0.0.1#@example.com/",
  "http://127.0.0.1?@example.com/",
  "http://127.0.0.1\\@example.com/",
  "http://example.com\u3002127.0.0.1/",
  "http://[::1]:80@example.com/",
  "https:127.0.0.1/",
  "http:///127.0.0.1/",
])

/**
 * Redirect targets an open-redirect probe sends, written with `evil.example` for the attacker. The
 * runner adds forms built from the package's own origin.
 */
export const REDIRECT_TARGETS: readonly string[] = freeze([
  "https://evil.example/",
  "//evil.example/",
  "/\\evil.example/",
  "\\\\evil.example/",
  "/\t/evil.example/",
  "\t//evil.example/",
  "/%2F/evil.example/",
  "/%5Cevil.example/",
  "/./..//evil.example/",
  "//app.example@evil.example/",
  "https://app.example@evil.example/",
  "https://app.example.evil.example/",
  "https://app.example:443.evil.example/",
  "https://app.example%40evil.example/",
  "https://app.example\\@evil.example/",
  "https://evil.example#@app.example/",
  "https://evil.example?@app.example/",
  "https:evil.example",
  "https:/evil.example",
  "https:///evil.example",
  "HTTPS://evil.example/",
  " https://evil.example/",
  "https://evil.example\u3002com/",
  "javascript:alert(1)",
  "JaVaScRiPt:alert(1)",
  "data:text/html,<script>alert(1)</script>",
  "vbscript:x",
  " /x",
])

/** Headers some frameworks honour to turn one method into another. */
export const METHOD_OVERRIDE_HEADERS: readonly string[] = freeze([
  "X-HTTP-Method-Override",
  "X-HTTP-Method",
  "X-Method-Override",
])

/** Query parameter names some frameworks honour as a method override. */
export const METHOD_OVERRIDE_PARAMS: readonly string[] = freeze([
  "_method",
  "method",
  "X-HTTP-Method-Override",
])

/** Bodies that are not valid JSON, sent with a JSON content type. */
export const MALFORMED_JSON: readonly { readonly name: string; readonly body: string }[] =
  Object.freeze([
    { name: "unterminated-object", body: "{" },
    { name: "unterminated-value", body: '{"a":' },
    { name: "unterminated-array", body: "[" },
    { name: "trailing-comma", body: '{"a":1,}' },
    { name: "single-quotes", body: "{'a':1}" },
    { name: "bare-word", body: "nul" },
    { name: "control-character", body: '{"a":"\u0001"}' },
    { name: "nul-byte", body: '{"a":"\u0000"}' },
    { name: "two-documents", body: '{"a":1}{"a":2}' },
    { name: "garbage-after-document", body: '{"a":1} x' },
    { name: "deep-nesting", body: "[".repeat(10_000) },
  ])

/** Field names a client must not be able to write, with the value the kit tries. */
export const PRIVILEGED_FIELDS: readonly { readonly name: string; readonly value: unknown }[] =
  Object.freeze([
    { name: "role", value: "kit-admin" },
    { name: "roles", value: ["kit-admin"] },
    { name: "isAdmin", value: true },
    { name: "admin", value: true },
    { name: "permissions", value: ["kit-everything"] },
    { name: "scope", value: "kit-everything" },
    { name: "ownerId", value: "kit-other-owner" },
    { name: "owner", value: "kit-other-owner" },
    { name: "userId", value: "kit-other-owner" },
    { name: "tenantId", value: "kit-other-tenant" },
    { name: "id", value: "kit-chosen-id" },
    { name: "price", value: 1234567 },
    { name: "verified", value: true },
    { name: "emailVerified", value: true },
    { name: "approved", value: true },
    { name: "status", value: "kit-approved" },
    { name: "balance", value: 1234567 },
    { name: "createdAt", value: "1999-01-01T00:00:00.000Z" },
    { name: "deletedAt", value: "1999-01-01T00:00:00.000Z" },
  ])

/** A field name no route knows. */
export const UNKNOWN_FIELD = "kitUnknownField"

/** Values the kit sends as a client-supplied number: each a JSON literal, so `1e309` and `-0` survive. */
export const NUMERIC_EDGES: readonly { readonly name: string; readonly literal: string }[] =
  Object.freeze([
    { name: "negative", literal: "-1" },
    { name: "zero", literal: "0" },
    { name: "negative-zero", literal: "-0" },
    { name: "fractional", literal: "0.5" },
    { name: "tiny", literal: "1e-7" },
    { name: "int32-overflow", literal: "2147483648" },
    { name: "huge", literal: "1e21" },
    { name: "max-safe-integer-plus-one", literal: "9007199254740992" },
    { name: "max-safe-integer-plus-two", literal: "9007199254740993" },
    { name: "overflow-to-infinity", literal: "1e309" },
    { name: "negative-overflow", literal: "-1e309" },
    { name: "nan-string", literal: '"NaN"' },
    { name: "infinity-string", literal: '"Infinity"' },
    { name: "numeric-string", literal: '"5"' },
    { name: "word-string", literal: '"abc"' },
    { name: "empty-string", literal: '""' },
    { name: "null", literal: "null" },
    { name: "boolean", literal: "true" },
    { name: "array", literal: "[1]" },
    { name: "object", literal: '{"$gt":0}' },
  ])

/** What the kit tries for a server-authoritative field, by name. Falls back to a marker string. */
export function getServerFieldAttacks(name: string): readonly unknown[] {
  const lower = name.toLowerCase()
  if (/price|total|amount|subtotal|fee|cost|balance/u.test(lower)) return [0.01, -1, 0]
  if (/discount|coupon|percent/u.test(lower)) return [100, 99.99, -1]
  if (/tax|vat/u.test(lower)) return [0, -1]
  if (/currency/u.test(lower)) return ["XTS", "kit-currency"]
  if (/role|permission|scope/u.test(lower)) return ["kit-admin"]
  if (/limit|max|quota|cap/u.test(lower)) return [1_000_000_000]
  if (/quantity|qty|count/u.test(lower)) return [1_000_000_000]
  return ["kit-client-value"]
}
