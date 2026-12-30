// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
import { createHmac, timingSafeEqual } from "node:crypto"
import { describe, expect, it } from "vitest"
import type { Case, CaseResult } from "../security/types.js"
import { getFromB64url, getHmacSha256, SUBTLE, getUtf8 } from "../security/tokens/encode.js"
import { generateJwtKeys, listJwtCases, type JwtAlg, type JwtKeys } from "../security/tokens/jwt.js"
import { listWebhookCases } from "../security/tokens/webhook.js"

async function runAll(cases: readonly Case[]): Promise<Record<string, CaseResult>> {
  const out: Record<string, CaseResult> = {}
  for (const c of cases) out[c.id] = await c.run()
  return out
}
const getFailing = (results: Record<string, CaseResult>): string[] =>
  Object.entries(results)
    .filter(([, r]) => !r.ok)
    .map(([id]) => id)

const NOW = 1_800_000_000_000
const SECRET = "whsec_kit_test"
const getMac = (text: string): string => createHmac("sha256", SECRET).update(text).digest("hex")
const getCanonicalOf = (raw: string): string => {
  const sort = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(sort)
      : v !== null && typeof v === "object"
        ? Object.fromEntries(
            Object.entries(v)
              .sort(([a], [b]) => (a < b ? -1 : 1))
              .map(([k, x]) => [k, sort(x)]),
          )
        : v
  return JSON.stringify(sort(JSON.parse(raw)))
}

type Mode = "raw-bytes" | "canonical-json"
function getReceiver(options: {
  mode: Mode
  tolerance: boolean
  guardBigIntegers?: boolean
}): (request: Request) => Promise<Response> {
  return async (request) => {
    try {
      const raw = await request.text()
      const header = request.headers.get("x-sig") ?? ""
      const t = /t=(\d+)/u.exec(header)?.[1]
      const given = /v1=([0-9a-f]+)/u.exec(header)?.[1]
      if (t === undefined || given === undefined) return new Response("no", { status: 401 })
      if (options.tolerance && Math.abs(NOW / 1000 - Number(t)) > 300)
        return new Response("old", { status: 400 })
      if (options.guardBigIntegers === true && /\d{16,}/u.test(raw))
        return new Response("big", { status: 400 })
      const covered = options.mode === "raw-bytes" ? raw : getCanonicalOf(raw)
      const expected = Buffer.from(getMac(`${t}.${covered}`))
      const got = Buffer.from(given)
      if (expected.length !== got.length || !timingSafeEqual(expected, got))
        return new Response("bad", { status: 401 })
      return new Response("ok", { status: 200 })
    } catch {
      return new Response("bad request", { status: 400 })
    }
  }
}
const getSigner =
  (mode: Mode) =>
  (raw: string, t: number): Record<string, string> => ({
    "x-sig": `t=${String(t)},v1=${getMac(`${String(t)}.${mode === "raw-bytes" ? raw : getCanonicalOf(raw)}`)}`,
  })

describe("listWebhookCases", () => {
  it("passes every case on a receiver that checks raw bytes and the tolerance", async () => {
    const results = await runAll(
      listWebhookCases({
        handleRequest: getReceiver({ mode: "raw-bytes", tolerance: true }),
        sign: getSigner("raw-bytes"),
        toleranceSeconds: 300,
        getNow: () => NOW,
      }),
    )
    expect(getFailing(results)).toEqual([])
    expect(Object.keys(results)).toContain("signatures-tokens/webhook-reserialised-body-refused")
  })

  it("fails the stale, future and replay cases on a receiver with no tolerance check", async () => {
    const results = await runAll(
      listWebhookCases({
        handleRequest: getReceiver({ mode: "raw-bytes", tolerance: false }),
        sign: getSigner("raw-bytes"),
        toleranceSeconds: 300,
        getNow: () => NOW,
      }),
    )
    expect(getFailing(results)).toEqual([
      "signatures-tokens/webhook-timestamp-stale",
      "signatures-tokens/webhook-timestamp-future",
      "signatures-tokens/webhook-replay-day-old",
    ])
    expect(results["signatures-tokens/webhook-signature-missing"]).toEqual({ ok: true })
    expect(results["signatures-tokens/webhook-genuine-accepted"]).toEqual({ ok: true })
  })

  it("fails the re-serialised case when the receiver verifies a canonical form but the package says raw bytes", async () => {
    const results = await runAll(
      listWebhookCases({
        handleRequest: getReceiver({ mode: "canonical-json", tolerance: true }),
        sign: getSigner("canonical-json"),
        toleranceSeconds: 300,
        getNow: () => NOW,
      }),
    )
    expect(getFailing(results)).toEqual(["signatures-tokens/webhook-reserialised-body-refused"])
  })

  it("with canonical-json: accepts a re-serialised body, refuses duplicate keys, and flags integers that collapse", async () => {
    const guarded = await runAll(
      listWebhookCases({
        handleRequest: getReceiver({
          mode: "canonical-json",
          tolerance: true,
          guardBigIntegers: true,
        }),
        sign: getSigner("canonical-json"),
        toleranceSeconds: 300,
        getNow: () => NOW,
        signatureCovers: "canonical-json",
      }),
    )
    expect(getFailing(guarded)).toEqual([])
    expect(Object.keys(guarded)).toContain("signatures-tokens/webhook-reserialised-body-accepted")
    expect(Object.keys(guarded)).not.toContain(
      "signatures-tokens/webhook-reserialised-body-refused",
    )
    const unguarded = await runAll(
      listWebhookCases({
        handleRequest: getReceiver({ mode: "canonical-json", tolerance: true }),
        sign: getSigner("canonical-json"),
        toleranceSeconds: 300,
        getNow: () => NOW,
        signatureCovers: "canonical-json",
      }),
    )
    expect(getFailing(unguarded)).toEqual([
      "signatures-tokens/webhook-integers-collapse-to-one-number",
    ])
  })

  it("reports a throwing handler as a failure and does not throw", async () => {
    const results = await runAll(
      listWebhookCases({
        handleRequest: () => {
          throw new Error("boom")
        },
        sign: getSigner("raw-bytes"),
        toleranceSeconds: 300,
        getNow: () => NOW,
      }),
    )
    const genuine = results["signatures-tokens/webhook-genuine-accepted"]
    expect(genuine?.ok).toBe(false)
    if (genuine?.ok === false) expect(genuine.observed).toContain("boom")
  })
})

const ISS = "https://issuer.kit.invalid"
const AUD = "kit-audience"
const TYP = "at+jwt"
const decode = (part: string): unknown => JSON.parse(new TextDecoder().decode(getFromB64url(part)))

async function secureVerify(
  token: string,
  now: number,
  keys: JwtKeys,
  skew: number,
): Promise<boolean> {
  const parts = token.split(".")
  if (parts.length !== 3) throw new Error("shape")
  const [h = "", p = "", s = ""] = parts
  // atob drops whitespace, so a signature with a trailing newline would decode the same without this check.
  if (!parts.every((part) => /^[A-Za-z0-9_-]+$/u.test(part))) throw new Error("alphabet")
  const header = decode(h) as Record<string, unknown>
  const payload = decode(p) as Record<string, unknown>
  if (header === null || Array.isArray(header) || typeof header !== "object")
    throw new Error("header")
  if (payload === null || Array.isArray(payload) || typeof payload !== "object")
    throw new Error("payload")
  if (header["alg"] !== keys.alg || header["crit"] !== undefined || header["typ"] !== TYP)
    throw new Error("header values")
  if (keys.kid !== undefined && header["kid"] !== keys.kid) throw new Error("kid")
  const data = getUtf8(`${h}.${p}`)
  const signature = getFromB64url(s)
  let valid: boolean
  if (keys.alg === "HS256") {
    const expected = await getHmacSha256(keys.secret ?? new Uint8Array(0), data)
    valid = expected.length === signature.length && timingSafeEqual(expected, signature)
  } else if (keys.publicKey === undefined) valid = false
  else
    valid = await SUBTLE.verify(
      keys.alg === "RS256" ? { name: "RSASSA-PKCS1-v1_5" } : { name: "ECDSA", hash: "SHA-256" },
      keys.publicKey,
      signature,
      data,
    )
  if (!valid) throw new Error("signature")
  const t = now / 1000
  const aud = payload["aud"]
  if (payload["iss"] !== ISS || !(aud === AUD || (Array.isArray(aud) && aud.includes(AUD))))
    throw new Error("claims")
  const { exp, nbf } = payload
  if (typeof exp !== "number" || exp + skew <= t) throw new Error("exp")
  if (nbf !== undefined && (typeof nbf !== "number" || nbf - skew > t)) throw new Error("nbf")
  return true
}

describe("listJwtCases", () => {
  it.each(["ES256", "RS256", "HS256"] as const)(
    "passes every case on a verifier that pins the algorithm and checks every claim (%s)",
    async (alg: JwtAlg) => {
      const keys = await generateJwtKeys(alg, "k1")
      const results = await runAll(
        listJwtCases({
          verify: (token, { now }) => secureVerify(token, now, keys, 30),
          keys,
          claims: { iss: ISS, aud: AUD },
          clockSkewSeconds: 30,
          getNow: () => NOW,
          expectedType: TYP,
        }),
      )
      expect(getFailing(results)).toEqual([])
      const ids = Object.keys(results)
      expect(ids).toEqual(
        expect.arrayContaining([
          "signatures-tokens/jwt-alg-none",
          "signatures-tokens/jwt-alg-NONE",
          "signatures-tokens/jwt-kid-path-dev-null",
          "signatures-tokens/jwt-jku-attacker",
          "signatures-tokens/jwt-jwk-embedded-attacker-key",
          "signatures-tokens/jwt-typ-other-type",
          "signatures-tokens/jwt-exp-within-skew-accepted",
          "signatures-tokens/jwt-malformed-huge",
        ]),
      )
      expect(ids.includes("signatures-tokens/jwt-hs256-signed-with-public-key-der")).toBe(
        alg !== "HS256",
      )
    },
    180_000,
  )

  it("fails none, algorithm confusion and claim cases on a verifier that trusts the token's alg and skips aud", async () => {
    const keys = await generateJwtKeys("ES256", "k1")
    const spki = new Uint8Array(await SUBTLE.exportKey("spki", keys.publicKey as webcryptoKey))
    const getFlawed = async (token: string): Promise<boolean> => {
      const [h = "", p = "", s = ""] = token.split(".")
      const header = decode(h) as { alg?: string }
      const data = getUtf8(`${h}.${p}`)
      const sig = getFromB64url(s)
      if (typeof header.alg === "string" && header.alg.toLowerCase() === "none") return true
      if (header.alg === "HS256") {
        const expected = await getHmacSha256(spki, data)
        return expected.length === sig.length && timingSafeEqual(expected, sig)
      }
      return SUBTLE.verify(
        { name: "ECDSA", hash: "SHA-256" },
        keys.publicKey as webcryptoKey,
        sig,
        data,
      )
    }
    const results = await runAll(
      listJwtCases({ verify: getFlawed, keys, claims: { iss: ISS, aud: AUD }, getNow: () => NOW }),
    )
    const bad = getFailing(results)
    expect(bad).toEqual(
      expect.arrayContaining([
        "signatures-tokens/jwt-alg-none",
        "signatures-tokens/jwt-alg-None",
        "signatures-tokens/jwt-hs256-signed-with-public-key-der",
        "signatures-tokens/jwt-aud-wrong",
        "signatures-tokens/jwt-exp-expired",
      ]),
    )
    expect(results["signatures-tokens/jwt-genuine-accepted"]).toEqual({ ok: true })
    expect(results["signatures-tokens/jwt-flipped-signature-bit"]).toEqual({ ok: true })
  })

  it("fails a verifier that fetches the jku URL, and restores fetch afterwards", async () => {
    const keys = await generateJwtKeys("ES256")
    const before = globalThis.fetch
    const getFetching = async (token: string): Promise<boolean> => {
      const header = decode(token.split(".")[0] ?? "") as { jku?: string }
      if (header.jku !== undefined) await fetch(header.jku).catch(() => undefined)
      return false
    }
    const results = await runAll(listJwtCases({ verify: getFetching, keys, getNow: () => NOW }))
    const jku = results["signatures-tokens/jwt-jku-attacker"]
    expect(jku?.ok).toBe(false)
    if (jku?.ok === false) expect(jku.observed).toContain("attacker.invalid")
    expect(globalThis.fetch).toBe(before)
  })
})

type webcryptoKey = import("node:crypto").webcrypto.CryptoKey
