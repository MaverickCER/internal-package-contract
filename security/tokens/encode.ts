// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * Small WebCrypto helpers the token runners share: base64url, UTF-8 and an HMAC-SHA-256 that accepts any key
 * length, including the empty key a kid path attack signs with.
 */
import { webcrypto } from "node:crypto"

/** The WebCrypto `subtle` interface of Node, the only crypto the token runners use. */
export const SUBTLE = webcrypto.subtle

/**
 * @param text - the text to encode.
 * @returns the UTF-8 bytes of `text`.
 * @example
 * ```ts
 * utf8("a") // Uint8Array [97]
 * ```
 */
export function getUtf8(text: string): Uint8Array {
  return new TextEncoder().encode(text)
}

/**
 * @param bytes - the bytes to encode.
 * @returns the base64url form without padding.
 * @example
 * ```ts
 * b64url(new Uint8Array([251, 255])) // "-_8"
 * ```
 */
export function getB64url(bytes: Uint8Array): string {
  let binary = ""
  for (let at = 0; at < bytes.length; at += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000))
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "")
}

/**
 * @param text - base64url text, with or without padding.
 * @returns the decoded bytes.
 * @example
 * ```ts
 * getFromB64url("-_8") // Uint8Array [251, 255]
 * ```
 */
export function getFromB64url(text: string): Uint8Array {
  const padded = text
    .replaceAll("-", "+")
    .replaceAll("_", "/")
    .padEnd(Math.ceil(text.length / 4) * 4, "=")
  return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0))
}

/**
 * @param value - a JSON-serialisable value.
 * @returns the base64url of its JSON text.
 * @example
 * ```ts
 * getB64urlJson({ a: 1 }) // "eyJhIjoxfQ"
 * ```
 */
export function getB64urlJson(value: unknown): string {
  return getB64url(getUtf8(JSON.stringify(value)))
}

/**
 * HMAC-SHA-256 built on `subtle.digest`, because `subtle.importKey` refuses a zero-length HMAC key and the
 * empty key is exactly what a kid path attack signs with.
 *
 * @param key - the key bytes, any length.
 * @param data - the message.
 * @returns the 32-byte MAC.
 * @example
 * ```ts
 * (await getHmacSha256(new Uint8Array(0), utf8("x"))).length // 32
 * ```
 */
export async function getHmacSha256(key: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const getSha = async (input: Uint8Array): Promise<Uint8Array> =>
    new Uint8Array(await SUBTLE.digest("SHA-256", input))
  const block = new Uint8Array(64)
  block.set(key.length > 64 ? await getSha(key) : key)
  const inner = new Uint8Array(64 + data.length)
  const outer = new Uint8Array(96)
  for (let i = 0; i < 64; i += 1) {
    inner[i] = (block[i] ?? 0) ^ 0x36
    outer[i] = (block[i] ?? 0) ^ 0x5c
  }
  inner.set(data, 64)
  outer.set(await getSha(inner), 64)
  return getSha(outer)
}

/**
 * @param error - anything that was thrown.
 * @returns a one-line description of it.
 * @example
 * ```ts
 * describeError(new TypeError("x")) // "TypeError: x"
 * ```
 */
export function describeError(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error)
}
