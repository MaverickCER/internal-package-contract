// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * `listWebhookCases`: attacks on a webhook receiver that checks a signature and a timestamp.
 *
 * The package passes its fetch handler and a `sign` function that makes the signature headers for a body and a
 * timestamp. The runner sends a genuine delivery and then forged, stale, altered and malformed ones. A refusal is a
 * 4xx answer. No case throws.
 */
import type { Case, CaseResult } from "../types.js"
import { describeError } from "./encode.js"

/** What the signature covers, which decides how a re-serialised body must be treated. */
export type SignatureCovers = "raw-bytes" | "canonical-json"

/** Options of {@link listWebhookCases}. */
export interface WebhookCasesOptions {
  /** The package's receiver. */
  readonly handleRequest: (request: Request) => Response | Promise<Response>
  /**
   * Makes the signature headers for a delivery.
   *
   * @param rawBody - the exact request body text.
   * @param timestamp - the signing time, in epoch seconds.
   * @returns the headers to send, such as `{ "stripe-signature": "t=…,v1=…" }`.
   */
  readonly sign: (
    rawBody: string,
    timestamp: number,
  ) => Record<string, string> | Promise<Record<string, string>>
  /** The age, in seconds, past which a delivery is refused. */
  readonly toleranceSeconds: number
  /** The clock, in epoch milliseconds, the receiver uses. Default `Date.now`. */
  readonly getNow?: () => number
  /**
   * What the signature covers. `"raw-bytes"` (the default, Stripe's rule): any change to the bytes is refused, even
   * one that leaves the JSON value alone. `"canonical-json"`: the signature covers a canonical form of the JSON, so
   * a re-serialised body must verify and only a change of meaning is refused.
   */
  readonly signatureCovers?: SignatureCovers
  /** The receiver's URL. Default `https://kit.invalid/webhook`. */
  readonly url?: string
  /**
   * A genuine JSON object body that the receiver accepts. It should contain a space after a colon, so that a
   * re-serialised copy differs in bytes. Default: a small event.
   */
  readonly body?: string
  /** The body's content type. Default `application/json`. */
  readonly contentType?: string
}

const DEFAULT_BODY =
  '{"id": "evt_kit_1", "type": "kit.test", "data": {"amount": 100, "currency": "usd"}}'

const corrupt = (value: string): string => {
  const last = value.slice(-1)
  return `${value.slice(0, -1)}${last === "0" ? "1" : "0"}`
}
const corruptAll = (headers: Record<string, string>): Record<string, string> =>
  Object.fromEntries(Object.entries(headers).map(([name, value]) => [name, corrupt(value)]))

/**
 * Runs the webhook attacks against a receiver.
 *
 * Cases: a genuine delivery is accepted; a missing, wrong, empty, truncated and padded signature; a signature over
 * a different body; a stale timestamp, a future one and a day-old replay; a body changed after signing; an empty
 * body under a genuine signature; the same wrong signature supplied twice; with `"raw-bytes"`, a body
 * re-serialised to the same JSON value; with `"canonical-json"`, a re-serialised body that must verify, a
 * duplicate key whose last value changes the meaning, and two integers that collapse to one number.
 *
 * HTTP header names are case-insensitive, so the runner does not vary their case: `Headers` normalises it before
 * the receiver sees it.
 *
 * @param options - the receiver, the signer and the tolerance. See {@link WebhookCasesOptions}.
 * @returns the cases.
 * @example
 * ```ts
 * const cases = listWebhookCases({
 *   handler: (request) => app.fetch(request),
 *   sign: (body, t) => ({ "x-signature": `t=${t},v1=${hmacHex(`${t}.${body}`)}` }),
 *   toleranceSeconds: 300,
 * })
 * ```
 */
export function listWebhookCases(options: WebhookCasesOptions): Case[] {
  const covers = options.signatureCovers ?? "raw-bytes"
  const clock = options.getNow ?? Date.now
  const body = options.body ?? DEFAULT_BODY
  const url = options.url ?? "https://kit.invalid/webhook"
  const tolerance = options.toleranceSeconds
  const sources = [
    "CWE-347",
    "CWE-294",
    "none: ASVS v5.0.0 has no webhook requirement; the vendor rule is in Stripe's webhook signature documentation (raw body, five-minute tolerance, replay)",
  ]
  const cases: Case[] = []

  const send = async (
    rawBody: string,
    headers: Record<string, string>,
    duplicate = false,
  ): Promise<number> => {
    const request = new Request(url, {
      method: "POST",
      headers: { "content-type": options.contentType ?? "application/json", ...headers },
      body: rawBody,
    })
    if (duplicate)
      for (const [name, value] of Object.entries(headers)) request.headers.append(name, value)
    return (await options.handleRequest(request)).status
  }

  const add = (
    id: string,
    expect: "accept" | "refuse",
    attempt: (t: number) => Promise<number>,
    fix: string,
  ): void => {
    cases.push({
      id: `signatures-tokens/webhook-${id}`,
      category: "signatures-tokens",
      sources,
      async run(): Promise<CaseResult> {
        try {
          const status = await attempt(Math.floor(clock() / 1000))
          if (expect === "accept")
            return status >= 200 && status < 300
              ? { ok: true }
              : {
                  ok: false,
                  observed: `The receiver answered ${String(status)} to a delivery it should accept.`,
                  fix,
                }
          if (status >= 400 && status < 500) return { ok: true }
          return {
            ok: false,
            observed:
              status >= 500
                ? `The receiver answered ${String(status)} (a crash, not a refusal).`
                : `The receiver answered ${String(status)} and took the delivery.`,
            fix,
          }
        } catch (error) {
          return {
            ok: false,
            observed: `The receiver threw: ${describeError(error)}`,
            fix: "Answer a refusal with a 4xx status and never throw out of the handler.",
          }
        }
      },
    })
  }

  const getSigned = async (t: number, raw = body): Promise<Record<string, string>> =>
    options.sign(raw, t)
  const checkAll =
    "Verify the signature and the timestamp before acting on the body, and answer 4xx on any failure."

  add(
    "genuine-accepted",
    "accept",
    async (t) => send(body, await getSigned(t)),
    "Accept a delivery signed with the configured secret and a current timestamp, or pass a sign() that matches the receiver.",
  )
  add("signature-missing", "refuse", () => send(body, {}), checkAll)
  add(
    "signature-wrong",
    "refuse",
    async (t) => send(body, corruptAll(await getSigned(t))),
    checkAll,
  )
  add(
    "signature-empty",
    "refuse",
    async (t) =>
      send(body, Object.fromEntries(Object.keys(await getSigned(t)).map((name) => [name, ""]))),
    checkAll,
  )
  add(
    "signature-truncated",
    "refuse",
    async (t) =>
      send(
        body,
        Object.fromEntries(
          Object.entries(await getSigned(t)).map(([n, v]) => [
            n,
            v.slice(0, Math.max(1, Math.floor(v.length / 2))),
          ]),
        ),
      ),
    "Compare the whole signature; refuse a short one.",
  )
  add(
    "signature-padded",
    "refuse",
    async (t) =>
      send(
        body,
        Object.fromEntries(Object.entries(await getSigned(t)).map(([n, v]) => [n, `${v}00`])),
      ),
    "Compare the whole signature; refuse trailing bytes.",
  )
  add(
    "signature-over-other-body",
    "refuse",
    async (t) => send(body, await getSigned(t, '{"id": "evt_kit_other"}')),
    "Verify the signature over the body that arrived.",
  )
  add(
    "signature-supplied-twice",
    "refuse",
    async (t) => send(body, corruptAll(await getSigned(t)), true),
    checkAll,
  )
  add(
    "timestamp-stale",
    "refuse",
    async (t) => send(body, await getSigned(t - tolerance - 2)),
    `Refuse a delivery whose signed timestamp is more than ${String(tolerance)} seconds old.`,
  )
  add(
    "timestamp-future",
    "refuse",
    async (t) => send(body, await getSigned(t + tolerance + 2)),
    `Refuse a delivery whose signed timestamp is more than ${String(tolerance)} seconds ahead of the clock.`,
  )
  add(
    "replay-day-old",
    "refuse",
    async (t) => send(body, await getSigned(t - 86_400)),
    "Refuse a captured delivery replayed after the tolerance. Check the timestamp the signature covers.",
  )
  if (tolerance >= 2)
    add(
      "timestamp-inside-tolerance-accepted",
      "accept",
      async (t) => send(body, await getSigned(t - Math.floor(tolerance / 2))),
      "Accept a delivery inside the tolerance.",
    )
  add(
    "body-changed-after-signing",
    "refuse",
    async (t) =>
      send(
        /\d/u.test(body) ? body.replace(/\d/u, (d) => (d === "9" ? "8" : "9")) : `${body}x`,
        await getSigned(t),
      ),
    checkAll,
  )
  add(
    "body-empty-under-genuine-signature",
    "refuse",
    async (t) => send("", await getSigned(t)),
    checkAll,
  )

  let value: unknown
  try {
    value = JSON.parse(body)
  } catch {
    value = undefined
  }
  const compact = value === undefined ? `${body}\n` : JSON.stringify(value)
  const reserialised = compact === body ? JSON.stringify(value, null, 2) : compact
  if (covers === "raw-bytes")
    add(
      "reserialised-body-refused",
      "refuse",
      async (t) => send(reserialised, await getSigned(t)),
      "Verify the signature over the raw request bytes, read before any JSON parser or framework middleware touches the body.",
    )
  else {
    add(
      "reserialised-body-accepted",
      "accept",
      async (t) => send(reserialised, await getSigned(t)),
      'With a canonical-JSON signature, a body re-serialised to the same JSON value must verify. Pass signatureCovers: "raw-bytes" if the signature is over the bytes.',
    )
    add(
      "duplicate-key-changes-meaning",
      "refuse",
      async (t) => send(body.replace(/\}\s*$/u, ',"id": "evt_kit_dup"}'), await getSigned(t)),
      "Refuse a body with duplicate keys, or canonicalise it the way the signer did, so the last duplicate cannot change the meaning.",
    )
    const big = '{"id": "evt_kit_n", "n": 9007199254740993}'
    add(
      "integers-collapse-to-one-number",
      "refuse",
      async (t) => send(big.replace("993", "992"), await getSigned(t, big)),
      "Do not verify over a canonical form built from a parsed double: two different integers above 2^53 collapse to one value. Verify the raw text, or parse numbers losslessly.",
    )
  }
  return cases
}
