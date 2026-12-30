// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * Frozen data for category 4, Unicode and encoding. Each text is stored as code points where it holds
 * a lone surrogate, because strict-JSON tools reject unpaired surrogates in a string literal.
 */

/** One trap text. */
export interface UnicodeTrap {
  /** Stable id. */
  readonly id: string
  /** The text as code points. Lone surrogates are legal here. */
  readonly codepoints: readonly number[]
}

/** @returns the text the trap's code points spell. */
function spell(codepoints: readonly number[]): string {
  return codepoints.map((code) => String.fromCodePoint(code)).join("")
}

const getText = (value: string): readonly number[] =>
  Array.from(value, (ch) => ch.codePointAt(0) as number)

/**
 * Lone and reversed surrogates, NFC and NFD forms, confusables, bidi and zero-width controls, null
 * bytes, noncharacters, combining-mark floods, case-fold changers, and CRLF and line-break injection.
 *
 * @example
 * ```ts
 * for (const trap of UNICODE_TRAPS) formatUnicodeText(trap)
 * ```
 */
export const UNICODE_TRAPS: readonly UnicodeTrap[] = Object.freeze(
  [
    { id: "lone-high-surrogate", codepoints: [0x61, 0xd800, 0x62] },
    { id: "lone-low-surrogate", codepoints: [0x61, 0xdc00, 0x62] },
    { id: "reversed-surrogate-pair", codepoints: [0xdc00, 0xd800] },
    { id: "astral-valid", codepoints: [0x1f511, 0x1f512] },
    { id: "nfc-e-acute", codepoints: [0xe9] },
    { id: "nfd-e-acute", codepoints: [0x65, 0x301] },
    { id: "nfc-angstrom-sign", codepoints: [0x212b] },
    { id: "nfd-angstrom", codepoints: [0x41, 0x30a] },
    { id: "hangul-jamo", codepoints: [0x1112, 0x1161, 0x11ab] },
    { id: "confusable-cyrillic-a", codepoints: getText("p\u0430ypal") },
    { id: "confusable-greek-omicron", codepoints: getText("g\u03BFogle") },
    { id: "confusable-fullwidth-admin", codepoints: getText("\uFF21\uFF24\uFF2D\uFF29\uFF2E") },
    { id: "confusable-kelvin-sign", codepoints: [0x212a] },
    { id: "confusable-dotless-i", codepoints: getText("\u0131d") },
    { id: "confusable-long-s", codepoints: getText("\u017Fecret") },
    { id: "bidi-override", codepoints: getText("invoice\u202Efdp.exe") },
    {
      id: "bidi-embeddings",
      codepoints: [
        0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069, 0x200e, 0x200f,
      ],
    },
    { id: "zero-width", codepoints: [0x61, 0x200b, 0x200c, 0x200d, 0x2060, 0xfeff, 0x62] },
    { id: "null-byte", codepoints: getText("name\u0000.png") },
    { id: "null-byte-escaped", codepoints: getText("name%00.png") },
    { id: "noncharacters", codepoints: [0xfdd0, 0xfffe, 0xffff, 0x1fffe, 0x10ffff] },
    { id: "replacement-char", codepoints: [0xfffd] },
    { id: "overlong-dot-slash", codepoints: getText("%C0%AE%C0%AE%2F") },
    { id: "overlong-slash", codepoints: getText("%E0%80%AF") },
    { id: "overlong-nul", codepoints: getText("%C0%80") },
    { id: "double-encoded-traversal", codepoints: getText("%252e%252e%252f") },
    { id: "invalid-utf8-as-latin1", codepoints: [0xc3, 0x28, 0xa0, 0xa1, 0xe2, 0x28, 0xa1] },
    { id: "combining-flood", codepoints: [0x61, ...Array.from({ length: 10_000 }, () => 0x301)] },
    { id: "case-fold-changers", codepoints: getText("\u1E9E\u0130\uFB03 ss i\u0307 ffi") },
    { id: "crlf-header-injection", codepoints: getText("a\r\nSet-Cookie: kit=1") },
    { id: "crlf-response-split", codepoints: getText("a\r\n\r\n<html>kit</html>") },
    { id: "lf-status-line", codepoints: getText("a\nHTTP/1.1 200 OK") },
    { id: "percent-crlf", codepoints: getText("a%0d%0aSet-Cookie:%20kit=1") },
    { id: "unicode-line-breaks", codepoints: [0x61, 0x2028, 0x2029, 0x85, 0x62] },
    { id: "control-characters", codepoints: Array.from({ length: 32 }, (_, i) => i) },
    { id: "ansi-escape", codepoints: getText("\u001b[31mred\u001b[0m\u001b]0;title\u0007") },
  ].map((item) => Object.freeze({ id: item.id, codepoints: Object.freeze(item.codepoints) })),
)

/**
 * @param trap - one of `UNICODE_TRAPS`.
 * @returns the text its code points spell.
 * @example
 * ```ts
 * formatUnicodeText({ id: "x", codepoints: [0x61, 0x62] }) // "ab"
 * ```
 */
export function formatUnicodeText(trap: UnicodeTrap): string {
  return spell(trap.codepoints)
}
