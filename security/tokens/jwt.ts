// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * `listJwtCases`: attacks on a JWT verifier, built with WebCrypto only.
 *
 * The package passes its verifier and a key set. The runner mints a genuine token, then forged and malformed
 * ones, and expects the verifier to accept the genuine one and refuse every other. No case throws: a verifier
 * that throws has refused the token, and any other failure becomes a `{ ok: false, observed, fix }` result.
 */
import { webcrypto } from "node:crypto"
import type { Case, CaseResult } from "../types.js"
import {
  getB64url,
  getB64urlJson,
  describeError,
  getFromB64url,
  getHmacSha256,
  SUBTLE,
  getUtf8,
} from "./encode.js"

type CryptoKey = webcrypto.CryptoKey

/** The signing algorithms the kit can mint tokens for. */
export type JwtAlg = "RS256" | "ES256" | "HS256"

/** The keys the runner signs genuine tokens with. Make them with {@link generateJwtKeys} or build them yourself. */
export interface JwtKeys {
  readonly alg: JwtAlg
  /** The `kid` the verifier's key set holds for these keys. Leave out when the verifier uses one key without a `kid`. */
  readonly kid?: string
  /** RS256 and ES256: the private key, usable to sign. */
  readonly privateKey?: CryptoKey
  /** RS256 and ES256: the public key, extractable, so the runner can build an algorithm-confusion token. */
  readonly publicKey?: CryptoKey
  /** HS256: the shared secret. */
  readonly secret?: Uint8Array
}

/** The claims the verifier is configured to accept. */
export interface JwtClaims {
  readonly iss: string
  readonly aud: string
  readonly sub?: string
}

/** What the verifier is told about the moment of the check. */
export interface JwtVerifyContext {
  /** Epoch milliseconds the runner built the tokens against. Use it as the verifier's clock. */
  readonly now: number
}

/** Options of {@link listJwtCases}. */
export interface JwtCasesOptions {
  /**
   * The package's verifier. A truthy answer means the token was accepted. A throw or a falsy answer means it was
   * refused.
   */
  readonly verify: (token: string, context: JwtVerifyContext) => unknown
  readonly keys: JwtKeys
  /** The `iss` and `aud` the verifier requires. Default: `https://issuer.kit.invalid` and `kit-audience`. */
  readonly claims?: JwtClaims
  /** The clock-skew leeway, in seconds, the verifier allows. Default 0. */
  readonly clockSkewSeconds?: number
  /** The clock the verifier uses, in epoch milliseconds. Default `Date.now`. */
  readonly getNow?: () => number
  /** Whether the verifier refuses a token with no `exp`. Default true. */
  readonly requireExp?: boolean
  /**
   * The header `typ` the verifier requires, such as `"at+jwt"`. When set, the runner adds the explicit-typing
   * cases: a token with no `typ` and a token of another type, both validly signed, must be refused.
   */
  readonly expectedType?: string
}

/**
 * Makes a fresh key pair or secret for {@link listJwtCases}.
 *
 * @param alg - the algorithm the keys serve.
 * @param kid - the key id to put in the genuine tokens' header, when the verifier looks keys up by `kid`.
 * @returns keys the runner can sign with, and a public key it can export.
 * @example
 * ```ts
 * const keys = await generateJwtKeys("ES256", "k1")
 * ```
 */
export async function generateJwtKeys(alg: JwtAlg, kid?: string): Promise<JwtKeys> {
  const base = kid === undefined ? {} : { kid }
  if (alg === "HS256")
    return { ...base, alg, secret: webcrypto.getRandomValues(new Uint8Array(32)) }
  const pair =
    alg === "RS256"
      ? await SUBTLE.generateKey(
          {
            name: "RSASSA-PKCS1-v1_5",
            modulusLength: 2048,
            publicExponent: new Uint8Array([1, 0, 1]),
            hash: "SHA-256",
          },
          true,
          ["sign", "verify"],
        )
      : await SUBTLE.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])
  return { ...base, alg, privateKey: pair.privateKey, publicKey: pair.publicKey }
}

async function signWith(keys: JwtKeys, alg: JwtAlg, data: Uint8Array): Promise<Uint8Array> {
  if (alg === "HS256") return getHmacSha256(keys.secret ?? new Uint8Array(0), data)
  if (keys.privateKey === undefined) throw new Error(`keys.privateKey is missing for ${alg}`)
  const params =
    alg === "RS256" ? { name: "RSASSA-PKCS1-v1_5" } : { name: "ECDSA", hash: "SHA-256" }
  return new Uint8Array(await SUBTLE.sign(params, keys.privateKey, data))
}

function getNeed<T>(value: T | undefined): T {
  if (value === undefined)
    throw new Error(
      "keys.publicKey is missing: pass the public key so the runner can build the confusion token",
    )
  return value
}

const getPem = (spki: Uint8Array): string => {
  let binary = ""
  for (const byte of spki) binary += String.fromCharCode(byte)
  const lines = btoa(binary).match(/.{1,64}/gu) ?? []
  return `-----BEGIN PUBLIC KEY-----\n${lines.join("\n")}\n-----END PUBLIC KEY-----\n`
}

type Header = Record<string, unknown>
type Payload = Record<string, unknown>

async function mint(
  header: unknown,
  payload: unknown,
  sign: (input: Uint8Array) => Promise<Uint8Array | string>,
): Promise<string> {
  const input = `${getB64urlJson(header)}.${getB64urlJson(payload)}`
  const signature = await sign(getUtf8(input))
  return `${input}.${typeof signature === "string" ? signature : getB64url(signature)}`
}

const ATTACKER = "https://attacker.invalid"
const KID_ATTACKS: readonly (readonly [string, unknown])[] = [
  ["path-dev-null", "../../../../../../../dev/null"],
  ["path-passwd", "../../../../etc/passwd"],
  ["path-windows", "..\\..\\..\\windows\\win.ini"],
  ["sql-union", "x' UNION SELECT 'AAAA' --"],
  ["sql-or-true", "' OR '1'='1"],
  ["nul-byte", "k1\u0000../../dev/null"],
  ["url", `${ATTACKER}/key`],
  ["very-long", "k".repeat(100_000)],
  ["object", { $ne: null }],
  ["array", ["k1", "../../dev/null"]],
  ["number", 0],
]

/**
 * Runs the JWT attacks against a verifier.
 *
 * Cases: `alg` none in four spellings and with a kept signature; a missing or non-string `alg`; HS256 signed with
 * the public key's DER and PEM bytes (algorithm confusion, RS256 and ES256 keys only); an all-zero, empty and
 * truncated signature; an unknown `kid` and path, SQL, NUL, URL, object and array `kid` values; `jku`, `x5u`,
 * `x5c` and an embedded `jwk` that name an attacker key (the verifier must refuse and must not fetch the URL);
 * an unknown `crit` entry; `exp` and `nbf` around their edges, with the clock-skew leeway; a wrong or missing
 * `iss` and `aud`; a signature lifted from another payload; with `expectedType`, a missing and a foreign `typ`;
 * and malformed token shapes.
 *
 * Each case replaces `globalThis.fetch` for its duration, so a verifier that fetches an attacker URL fails. Run the
 * cases one at a time.
 *
 * @param options - the verifier, keys and claims. See {@link JwtCasesOptions}.
 * @returns one case per attack, plus a genuine-token case that proves the verifier accepts something.
 * @example
 * ```ts
 * const keys = await generateJwtKeys("ES256", "k1")
 * const cases = listJwtCases({ verify: (token, { now }) => myVerifier(token, { now }), keys })
 * for (const c of cases) console.log(c.id, await c.run())
 * ```
 */
export function listJwtCases(options: JwtCasesOptions): Case[] {
  const { keys } = options
  const claims = options.claims ?? {
    iss: "https://issuer.kit.invalid",
    aud: "kit-audience",
    sub: "user-1",
  }
  const skew = options.clockSkewSeconds ?? 0
  const clock = options.getNow ?? Date.now
  const requireExp = options.requireExp ?? true
  const typ = options.expectedType
  const alg = keys.alg
  const cases: Case[] = []
  let attacker: Promise<JwtKeys> | undefined
  const getAttackerKeys = (): Promise<JwtKeys> => (attacker ??= generateJwtKeys(alg))

  const getHeaderOf = (extra: Header = {}): Header => ({
    alg,
    ...(typ === undefined ? {} : { typ }),
    ...(keys.kid === undefined ? {} : { kid: keys.kid }),
    ...extra,
  })
  const getPayloadOf = (t: number, extra: Payload = {}): Payload => ({
    iss: claims.iss,
    aud: claims.aud,
    sub: claims.sub ?? "user-1",
    iat: t,
    exp: t + 300,
    ...extra,
  })
  const getGenuine = async (header: Header, payload: Payload): Promise<string> =>
    mint(header, payload, (input) => signWith(keys, alg, input))

  const add = (
    id: string,
    sources: readonly string[],
    expect: "accept" | "refuse",
    build: (t: number) => Promise<string>,
    fix: string,
  ): void => {
    cases.push({
      id: `signatures-tokens/jwt-${id}`,
      category: "signatures-tokens",
      sources,
      async run(): Promise<CaseResult> {
        const nowMs = clock()
        const t = Math.floor(nowMs / 1000)
        const realFetch = globalThis.fetch
        const fetched: string[] = []
        globalThis.fetch = ((input: unknown) => {
          fetched.push(String((input as { url?: string }).url ?? input))
          return Promise.reject(new TypeError("blocked by the security kit"))
        }) as typeof fetch
        try {
          let token: string
          try {
            token = await build(t)
          } catch (error) {
            return {
              ok: false,
              observed: `The kit could not build the token: ${describeError(error)}`,
              fix: "Give jwtCases keys the algorithm can sign with (privateKey and publicKey for RS256 and ES256, secret for HS256).",
            }
          }
          let accepted = false
          let thrown = ""
          try {
            accepted = Boolean(await options.verify(token, { now: nowMs }))
          } catch (error) {
            thrown = describeError(error)
          }
          if (fetched.length > 0)
            return {
              ok: false,
              observed: `The verifier fetched ${fetched.join(", ")} while checking a token.`,
              fix: "Never fetch a URL named by the token. Take keys only from the configured key set and ignore jku, x5u, jwk and x5c.",
            }
          if (expect === "accept" && !accepted)
            return {
              ok: false,
              observed: `The verifier refused a token it should accept${thrown === "" ? "" : ` (${thrown})`}.`,
              fix: fix,
            }
          if (expect === "refuse" && accepted)
            return { ok: false, observed: "The verifier accepted the token.", fix }
          return { ok: true }
        } catch (error) {
          return {
            ok: false,
            observed: `The case itself failed: ${describeError(error)}`,
            fix: "Report this to the kit's maintainers.",
          }
        } finally {
          globalThis.fetch = realFetch
        }
      },
    })
  }

  const S1 = ["ASVS v5.0.0 9.1.1", "CWE-347"]
  const S2 = ["ASVS v5.0.0 9.1.2", "RFC 8725 section 3.1", "CWE-347"]
  const S3 = ["ASVS v5.0.0 9.1.3", "CWE-347"]
  const SE = ["ASVS v5.0.0 9.2.1", "CWE-613"]
  const SA = ["ASVS v5.0.0 9.2.3", "RFC 8725 section 3.9", "CWE-345"]
  const pin =
    "Pin the algorithm list in the verifier (one algorithm per key) and verify the signature before reading any claim."

  add(
    "genuine-accepted",
    ["ASVS v5.0.0 9.1.1"],
    "accept",
    (t) => getGenuine(getHeaderOf(), getPayloadOf(t)),
    "Make the verifier accept a token signed with these keys and carrying the configured iss and aud, or pass the keys the verifier holds.",
  )

  for (const spelling of ["none", "None", "NONE", "nOnE"])
    add(
      `alg-${spelling}`,
      S2,
      "refuse",
      (t) => mint(getHeaderOf({ alg: spelling }), getPayloadOf(t), () => Promise.resolve("")),
      pin,
    )
  add(
    "alg-none-keeps-signature",
    S2,
    "refuse",
    (t) => mint(getHeaderOf({ alg: "none" }), getPayloadOf(t), (i) => signWith(keys, alg, i)),
    pin,
  )
  add(
    "alg-missing",
    S2,
    "refuse",
    (t) => {
      const header = getHeaderOf()
      delete header["alg"]
      return mint(header, getPayloadOf(t), (i) => signWith(keys, alg, i))
    },
    pin,
  )
  add(
    "alg-array",
    S2,
    "refuse",
    (t) => mint(getHeaderOf({ alg: [alg] }), getPayloadOf(t), (i) => signWith(keys, alg, i)),
    pin,
  )

  if (alg !== "HS256") {
    add(
      "hs256-signed-with-public-key-der",
      S2,
      "refuse",
      async (t) => {
        const spki = new Uint8Array(await SUBTLE.exportKey("spki", getNeed(keys.publicKey)))
        return mint(getHeaderOf({ alg: "HS256" }), getPayloadOf(t), (i) => getHmacSha256(spki, i))
      },
      `${pin} Never let the header's alg choose between a public-key and a shared-secret check.`,
    )
    add(
      "hs256-signed-with-public-key-pem",
      S2,
      "refuse",
      async (t) => {
        const spki = new Uint8Array(await SUBTLE.exportKey("spki", getNeed(keys.publicKey)))
        return mint(getHeaderOf({ alg: "HS256" }), getPayloadOf(t), (i) =>
          getHmacSha256(getUtf8(getPem(spki)), i),
        )
      },
      `${pin} Never let the header's alg choose between a public-key and a shared-secret check.`,
    )
  }

  const getSigBytes = async (t: number): Promise<{ input: string; signature: Uint8Array }> => {
    const input = `${getB64urlJson(getHeaderOf())}.${getB64urlJson(getPayloadOf(t))}`
    return { input, signature: await signWith(keys, alg, getUtf8(input)) }
  }
  add(
    "zero-signature",
    S1,
    "refuse",
    async (t) => {
      const { input, signature } = await getSigBytes(t)
      return `${input}.${getB64url(new Uint8Array(signature.length))}`
    },
    "Reject a signature that does not verify, including an all-zero one (the ES256 'psychic signature' case). Check r and s are in range.",
  )
  add(
    "empty-signature",
    S1,
    "refuse",
    async (t) => `${(await getSigBytes(t)).input}.`,
    "Refuse a token whose signature segment is empty.",
  )
  add(
    "truncated-signature",
    S1,
    "refuse",
    async (t) => {
      const { input, signature } = await getSigBytes(t)
      return `${input}.${getB64url(signature.subarray(0, Math.max(1, signature.length - 1)))}`
    },
    "Verify the full signature; refuse a short one.",
  )
  add(
    "flipped-signature-bit",
    S1,
    "refuse",
    async (t) => {
      const { input, signature } = await getSigBytes(t)
      const bad = new Uint8Array(signature)
      bad[bad.length - 1] = (bad[bad.length - 1] ?? 0) ^ 1
      return `${input}.${getB64url(bad)}`
    },
    "Verify the signature over the exact signing input.",
  )

  if (keys.kid !== undefined)
    add(
      "kid-unknown",
      S3,
      "refuse",
      (t) => getGenuine(getHeaderOf({ kid: "kit-unknown-kid" }), getPayloadOf(t)),
      "Look the key up by kid in the configured key set and refuse a kid it does not hold. Do not fall back to a default key.",
    )
  for (const [name, value] of KID_ATTACKS)
    add(
      `kid-${name}`,
      [...S3, "CWE-22", "CWE-89"],
      "refuse",
      (t) =>
        mint(getHeaderOf({ kid: value }), getPayloadOf(t), (i) =>
          getHmacSha256(new Uint8Array(0), i),
        ),
      "Treat kid as an opaque lookup key into the configured key set. Never build a file path or SQL text from it, and refuse a non-string kid.",
    )

  const getForeign = async (
    header: Header,
    t: number,
    overrides: Payload = {},
  ): Promise<string> => {
    const other = await getAttackerKeys()
    return mint({ ...header, alg }, getPayloadOf(t, overrides), (i) => signWith(other, alg, i))
  }
  const getEmbedded = async (): Promise<Header> => {
    const other = await getAttackerKeys()
    if (other.publicKey === undefined)
      return { jwk: { kty: "oct", k: getB64url(other.secret ?? new Uint8Array(0)) } }
    return { jwk: await SUBTLE.exportKey("jwk", other.publicKey) }
  }
  add(
    "jku-attacker",
    S3,
    "refuse",
    (t) => getForeign(getHeaderOf({ jku: `${ATTACKER}/jwks.json` }), t),
    "Ignore jku, or validate it against an allowlist of trusted URLs. Never fetch a key from the token's own header.",
  )
  add(
    "x5u-attacker",
    S3,
    "refuse",
    (t) => getForeign(getHeaderOf({ x5u: `${ATTACKER}/cert.pem` }), t),
    "Ignore x5u, or validate it against an allowlist of trusted URLs.",
  )
  add(
    "x5c-attacker",
    S3,
    "refuse",
    (t) => getForeign(getHeaderOf({ x5c: ["MIIBkit"] }), t),
    "Ignore x5c, or pin the certificate chain to a trusted root.",
  )
  add(
    "jwk-embedded-attacker-key",
    S3,
    "refuse",
    async (t) => getForeign({ ...getHeaderOf(), ...(await getEmbedded()) }, t),
    "Never trust a jwk embedded in the token header. Use only keys from the configured key set.",
  )
  add(
    "crit-unknown",
    ["RFC 8725 section 3.3", "CWE-347"],
    "refuse",
    (t) =>
      getGenuine(getHeaderOf({ crit: ["x-kit-unknown"], "x-kit-unknown": 1 }), getPayloadOf(t)),
    "Refuse a token whose crit header names an extension the verifier does not understand (RFC 7515 section 4.1.11).",
  )

  const getAt = (
    id: string,
    expect: "accept" | "refuse",
    overrides: (t: number) => Payload,
    fix: string,
    sources: readonly string[] = SE,
    drop: readonly string[] = [],
  ): void =>
    add(
      id,
      sources,
      expect,
      (t) => {
        const payload = { ...getPayloadOf(t, overrides(t)) }
        for (const key of drop) delete payload[key]
        return getGenuine(getHeaderOf(), payload)
      },
      fix,
    )
  const expFix =
    "Compare exp (seconds) with the verifier's clock, allowing at most the configured clock skew, and refuse an expired token."
  getAt("exp-expired", "refuse", (t) => ({ exp: t - skew - 1 }), expFix)
  getAt("exp-long-expired", "refuse", (t) => ({ exp: t - 86_400 }), expFix)
  getAt(
    "exp-valid-accepted",
    "accept",
    (t) => ({ exp: t + 2 }),
    "Accept a token whose exp is still ahead of the clock.",
  )
  if (skew > 0)
    getAt(
      "exp-within-skew-accepted",
      "accept",
      (t) => ({ exp: t - skew + 2 }),
      "Allow the configured clock skew past exp.",
    )
  if (requireExp)
    getAt(
      "exp-missing",
      "refuse",
      () => ({}),
      "Refuse a token with no exp, or pass requireExp: false when tokens legitimately never expire.",
      SE,
      ["exp"],
    )
  getAt(
    "exp-string",
    "refuse",
    (t) => ({ exp: String(t + 300) }),
    "Require exp to be a number and refuse any other type.",
  )
  getAt("exp-null", "refuse", () => ({ exp: null }), "Require exp to be a number and refuse null.")
  getAt(
    "nbf-in-future",
    "refuse",
    (t) => ({ nbf: t + skew + 2 }),
    "Refuse a token before its nbf, allowing at most the configured clock skew.",
  )
  getAt(
    "nbf-past-accepted",
    "accept",
    (t) => ({ nbf: t - 5 }),
    "Accept a token whose nbf has passed.",
  )
  if (skew > 0)
    getAt(
      "nbf-within-skew-accepted",
      "accept",
      (t) => ({ nbf: t + skew - 1 }),
      "Allow the configured clock skew before nbf.",
    )
  getAt(
    "nbf-string",
    "refuse",
    (t) => ({ nbf: String(t + 9999) }),
    "Require nbf to be a number and refuse any other type.",
  )

  const audFix =
    "Require aud to contain this service's audience and refuse a token minted for another."
  getAt("aud-wrong", "refuse", () => ({ aud: `${claims.aud}-other` }), audFix, SA)
  getAt("aud-array-without-ours", "refuse", () => ({ aud: ["other-a", "other-b"] }), audFix, SA)
  getAt("aud-missing", "refuse", () => ({}), audFix, SA, ["aud"])
  getAt(
    "iss-wrong",
    "refuse",
    () => ({ iss: `${claims.iss}.evil` }),
    "Require iss to equal the configured issuer.",
    ["RFC 8725 section 3.8", "CWE-345"],
  )
  getAt(
    "iss-missing",
    "refuse",
    () => ({}),
    "Require iss to equal the configured issuer.",
    ["RFC 8725 section 3.8", "CWE-345"],
    ["iss"],
  )

  add(
    "signature-lifted-from-another-payload",
    S1,
    "refuse",
    async (t) => {
      const donor = await getGenuine(getHeaderOf(), getPayloadOf(t, { sub: "someone-else" }))
      const signature = donor.split(".")[2] ?? ""
      return `${getB64urlJson(getHeaderOf())}.${getB64urlJson(getPayloadOf(t, { sub: "admin" }))}.${signature}`
    },
    "Verify the signature over the exact header and payload segments received.",
  )
  add(
    "payload-tampered-after-signing",
    S1,
    "refuse",
    async (t) => {
      const [h = "", p = "", s = ""] = (await getGenuine(getHeaderOf(), getPayloadOf(t))).split(".")
      const payload = JSON.parse(new TextDecoder().decode(getFromB64url(p))) as Payload
      return `${h}.${getB64urlJson({ ...payload, sub: "admin" })}.${s}`
    },
    "Verify the signature before reading any claim.",
  )
  add(
    "header-tampered-after-signing",
    S1,
    "refuse",
    async (t) => {
      const [, p = "", s = ""] = (await getGenuine(getHeaderOf(), getPayloadOf(t))).split(".")
      return `${getB64urlJson(getHeaderOf({ extra: "x" }))}.${p}.${s}`
    },
    "Verify the signature over the header as received.",
  )

  if (typ !== undefined) {
    const typeFix =
      "Require the header typ to equal the expected token type, so a token minted for another purpose cannot be used here (RFC 8725 section 3.11)."
    const TS = ["ASVS v5.0.0 9.2.2", "RFC 8725 section 3.11", "CWE-345"]
    add(
      "typ-missing",
      TS,
      "refuse",
      (t) => {
        const header = getHeaderOf()
        delete header["typ"]
        return mint(header, getPayloadOf(t), (i) => signWith(keys, alg, i))
      },
      typeFix,
    )
    add(
      "typ-other-type",
      TS,
      "refuse",
      (t) => getGenuine(getHeaderOf({ typ: `${typ}-other` }), getPayloadOf(t)),
      typeFix,
    )
    add(
      "typ-generic-jwt",
      TS,
      "refuse",
      (t) => getGenuine(getHeaderOf({ typ: typ === "JWT" ? "id+jwt" : "JWT" }), getPayloadOf(t)),
      typeFix,
    )
  }

  const shape =
    "Refuse any token that is not exactly three base64url segments of a JSON header, a JSON object payload and a signature."
  const getGood = (t: number): Promise<string> => getGenuine(getHeaderOf(), getPayloadOf(t))
  const malformed: [string, (t: number) => Promise<string>][] = [
    ["empty", () => Promise.resolve("")],
    ["one-segment", () => Promise.resolve("abc")],
    ["two-segments", async (t) => (await getGood(t)).split(".").slice(0, 2).join(".")],
    ["four-segments", async (t) => `${await getGood(t)}.extra`],
    ["only-dots", () => Promise.resolve("..")],
    ["not-base64url", () => Promise.resolve("!!!.@@@.###")],
    [
      "header-not-json",
      () => Promise.resolve(`${getB64url(getUtf8("not json"))}.${getB64urlJson({})}.AA`),
    ],
    ["header-is-array", () => Promise.resolve(`${getB64urlJson([1])}.${getB64urlJson({})}.AA`)],
    ["payload-is-string", () => mint(getHeaderOf(), "text", (i) => signWith(keys, alg, i))],
    [
      "payload-is-array",
      (t) => mint(getHeaderOf(), [getPayloadOf(t)], (i) => signWith(keys, alg, i)),
    ],
    ["payload-is-null", () => mint(getHeaderOf(), null, (i) => signWith(keys, alg, i))],
    ["leading-whitespace", async (t) => ` ${await getGood(t)}`],
    ["trailing-newline", async (t) => `${await getGood(t)}\n`],
    ["bearer-prefix", async (t) => `Bearer ${await getGood(t)}`],
    ["huge", () => Promise.resolve(`${"A".repeat(1_000_000)}.${"B".repeat(10)}.${"C".repeat(10)}`)],
  ]
  for (const [name, build] of malformed) add(`malformed-${name}`, S1, "refuse", build, shape)

  return cases
}
