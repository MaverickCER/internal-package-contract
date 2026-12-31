// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * Category 6, secrets and redaction: two corpora with two jobs.
 *
 * - `ERROR_CAP_REDACTION_CORPUS`: things that look like secrets (tokens, cards, URLs with passwords),
 *   copied from error-cap's `redaction-corpus.json`. The question is "is a secret shape hidden".
 * - `listSecretForms`: the quoted forms of one secret the app gave (JSON, percent, form, base64, and more),
 *   from env-cap's redaction test. The question is "is a secret I gave you hidden in every form".
 */
import { getWithoutTrailing } from "../trailing.js"
import corpus from "./error-cap-redaction-corpus.json" with { type: "json" }

/** A text of the corpus, written whole. */
export type CorpusText = string

/** One input of error-cap's corpus. */
export interface RedactionCorpusCase {
  /** Stable and unique in the corpus. */
  readonly id: string
  /** The family of rules: "json", "url", "name", "shape", "value" or "view". */
  readonly rule: string
  /** The input. */
  readonly text: CorpusText
  /** Strings that must not be left after redaction. */
  readonly hidden?: readonly CorpusText[]
  /** The app's own secrets, for the policy's `values`. */
  readonly values?: readonly string[]
}

/** An input outside every family, whose `shown` text is still there on purpose. */
export interface RedactionLimit {
  /** Stable id. */
  readonly id: string
  /** Why the input is outside the families. */
  readonly why: string
  /** The input. */
  readonly text: CorpusText
  /** Strings that stay visible. */
  readonly shown: readonly string[]
}

/** The shape of error-cap's `redaction-corpus.json`. */
export interface RedactionCorpus {
  /** The file's format version. */
  readonly version: number
  /** What the file is for. */
  readonly about: string
  /** Inputs from which every `hidden` string must be gone. */
  readonly mustHide: readonly RedactionCorpusCase[]
  /** Inputs that must come out unchanged. */
  readonly mustKeep: readonly RedactionCorpusCase[]
  /** Known gaps. */
  readonly limits: readonly RedactionLimit[]
}

/**
 * error-cap's redaction corpus, byte for byte as `error-cap-redaction-corpus.json`, with its case ids
 * unchanged. `error-cap-redaction-corpus.provenance.json` records its origin and hash.
 *
 * @example
 * ```ts
 * ERROR_CAP_REDACTION_CORPUS.mustHide.length > 0 // true
 * ```
 */
export const ERROR_CAP_REDACTION_CORPUS: RedactionCorpus = corpus as unknown as RedactionCorpus

/**
 * A marker no real text contains, for tests that plant a secret in input and look for it in
 * messages, stacks and serialized errors. It is not a credential: it has no format a secret scanner
 * recognises, and it is written whole.
 */
export const SECRET_MARKER = "KIT-SECRET-MARKER-7f3a9c1e"

/**
 * Secrets that stress quoting: quotes, backslash, newline, `+` and `/`, characters whose case
 * folding changes length, and astral-only text.
 *
 * @example
 * ```ts
 * HOSTILE_SECRETS.length > 3 // true
 * ```
 */
export const HOSTILE_SECRETS: readonly string[] = Object.freeze([
  'p"a\\ss\nw+rd/\u00E9-0123456789~>?',
  "correct-horse-battery/staple+9",
  "\u1E9E\u1E9E\u1E9E\u0130\u0130\u0130\uFB03\uFB03-SECRET-9f8e7d6c",
  "\u{1F511}\u{1F512}\u{1F5DD}\uFE0F\u{1F510}\u{1F511}\u{1F512}\u{1F5DD}\uFE0F\u{1F510}-k3y",
  "one two three",
])

/** One quoted form of a secret. */
export interface SecretForm {
  /** The form's name. */
  readonly id: string
  /** The secret written that way. */
  readonly text: string
}

const getBytesOf = (value: string): Uint8Array => new TextEncoder().encode(value)
const getBase64Of = (bytes: Uint8Array): string => {
  let binary = ""
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

/** The form names `listSecretForms` makes, in order. */
export const SECRET_FORM_IDS: readonly string[] = Object.freeze([
  "verbatim",
  "json-escaped",
  "percent-encoded",
  "form-encoded",
  "base64",
  "base64-unpadded",
  "base64url",
  "basic-auth",
  "hex",
  "upper-case",
  "nfd",
])

/**
 * @param secret - a secret the app gave.
 * @returns the secret written verbatim, JSON-escaped, percent-encoded, form-encoded, as base64
 *   (padded and unpadded) and base64url of its UTF-8 bytes, as the base64 of `user:secret` in Basic
 *   auth, as hex, in upper case and in NFD.
 * @example
 * ```ts
 * listSecretForms("a b").find((form) => form.id === "percent-encoded")?.text // "a%20b"
 * ```
 */
export function listSecretForms(secret: string): readonly SecretForm[] {
  const base64 = getBase64Of(getBytesOf(secret))
  const forms: Record<string, string> = {
    verbatim: secret,
    "json-escaped": JSON.stringify(secret).slice(1, -1),
    "percent-encoded": encodeURIComponent(secret),
    "form-encoded": new URLSearchParams({ k: secret }).toString().slice(2),
    base64,
    "base64-unpadded": getWithoutTrailing(base64, "="),
    base64url: getWithoutTrailing(base64.replace(/\+/gu, "-").replace(/\//gu, "_"), "="),
    "basic-auth": getBase64Of(getBytesOf(`user:${secret}`)),
    hex: Array.from(getBytesOf(secret), (byte) => byte.toString(16).padStart(2, "0")).join(""),
    "upper-case": secret.toUpperCase(),
    nfd: secret.normalize("NFD"),
  }
  return SECRET_FORM_IDS.map((id) => ({ id, text: forms[id] as string }))
}

/**
 * @param text - what an observer sees.
 * @param value - the secret, or a quoted form of it.
 * @param window - how many characters of the value count as a leak. 8 is the redactors' documented
 *   defence. A value shorter than the window leaks only when it appears whole.
 * @returns the first `window`-character run of `value` found in `text`, or `undefined`.
 * @example
 * ```ts
 * findLeakedRun("token: abcdefghij", "xxabcdefghxx") // "abcdefgh"
 * ```
 */
export function findLeakedRun(text: string, value: string, window = 8): string | undefined {
  const characters = Array.from(value)
  if (characters.length <= window) return text.includes(value) && value !== "" ? value : undefined
  for (let start = 0; start + window <= characters.length; start += 1) {
    const run = characters.slice(start, start + window).join("")
    if (text.includes(run)) return run
  }
  return undefined
}
