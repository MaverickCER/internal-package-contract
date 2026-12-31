// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * Category 4 for names and ids: Unicode traps applied to declared names (which a package keeps to a safe
 * alphabet) and to ids (which a package compares by exact code points, with no normalization).
 *
 * Lifted from a package's own Unicode name tests.
 */

/** One text that must not be accepted as a declared name. */
export interface NameTrap {
  /** Stable id. */
  readonly id: string
  /** What is wrong with the text. */
  readonly why: string
  /** The text. */
  readonly text: string
}

/** Two ids that look alike and must stay two ids. */
export interface IdentityPair {
  /** Stable id. */
  readonly id: string
  /** One spelling. */
  readonly a: string
  /** The other spelling. */
  readonly b: string
}

/**
 * Names a package that restricts declared names to ASCII must refuse: a combining mark, right-to-left
 * letters, a direction override, a Cyrillic look-alike, a zero-width character and a decomposed (NFD) form.
 *
 * @example
 * ```ts
 * NAME_TRAPS.map((trap) => trap.text)
 * ```
 */
export const NAME_TRAPS: readonly NameTrap[] = Object.freeze(
  [
    { id: "combining-mark", why: "a combining acute accent after e", text: "re\u0301ad" },
    { id: "right-to-left-letters", why: "Hebrew letters", text: "\u05e7\u05e8\u05d0" },
    {
      id: "direction-override",
      why: "a right-to-left override inside the name",
      text: "re\u202ead",
    },
    { id: "cyrillic-lookalike", why: "a Cyrillic a that looks like a Latin a", text: "\u0430dmin" },
    { id: "zero-width", why: "a zero-width space inside the name", text: "re\u200bad" },
    { id: "nfd-form", why: "a decomposed form of a composed letter", text: "jose\u0301" },
  ].map((item) => Object.freeze(item)),
)

/**
 * Id pairs that must not collapse into one id: composed and decomposed (NFC and NFD), Latin and
 * Cyrillic look-alikes, an id with and without a zero-width character, and a full-width spelling.
 *
 * @example
 * ```ts
 * IDENTITY_PAIRS.length // 4
 * ```
 */
export const IDENTITY_PAIRS: readonly IdentityPair[] = Object.freeze(
  [
    { id: "nfc-vs-nfd", a: "jos\u00e9", b: "jose\u0301" },
    { id: "latin-vs-cyrillic", a: "amy", b: "\u0430my" },
    { id: "plain-vs-zero-width", a: "amy", b: "a\u200bmy" },
    { id: "ascii-vs-fullwidth", a: "admin", b: "\uFF41\uFF44\uFF4D\uFF49\uFF4E" },
  ].map((item) => Object.freeze(item)),
)
