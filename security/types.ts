// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * The shapes every part of the security kit shares: a category, a case, a case's result and a kit.
 *
 * A runner takes the package's adapters and returns cases. A case states the first-party sources it
 * covers and, when it fails, what an attacker could observe and what to do next. `describeKit` (in
 * `@maverickcer/internal-package-contract/security/vitest`) turns a kit into tests.
 */

/** The kit's categories. Slugs, not numbers, so a new category never renumbers the others. */
export const CATEGORY_IDS = [
  "prototype-pollution",
  "resource-exhaustion",
  "hostile-values",
  "unicode-encoding",
  "output-injection",
  "secrets-redaction",
  "authn-authz",
  "request-parsing",
  "cross-origin",
  "rate-abuse",
  "response-hygiene",
  "data-exposure",
  "server-authoritative",
  "signatures-tokens",
  "concurrency",
  "supply-chain",
  "llm-features",
  "uploads",
  "timing-safe-compare",
  "file-confinement",
  "hostile-collaborator",
  "xml-deserialization",
] as const

/** One of the kit's categories. */
export type CategoryId = (typeof CATEGORY_IDS)[number]

/** What a case found. A failure says what was observed and what to change. */
export type CaseResult =
  { readonly ok: true } | { readonly ok: false; readonly observed: string; readonly fix: string }

/** One attack, run against the package's adapter. */
export interface Case {
  /** `<category>/<short-name>`, unique within a kit. */
  readonly id: string
  readonly category: CategoryId
  /**
   * The first-party items the case covers, such as `"ASVS v5.0.0 1.2.3"`, `"CWE-1321"`,
   * `"OWASP API3:2023"` or `"OWASP LLM01:2025"`. Each is read raw before the case ships. When no
   * first-party item fits, the entry is `"none: <reason>"`; an id is never stretched to fit.
   */
  readonly sources: readonly string[]
  /** Runs the attack. Never throws: a thrown error inside the package is reported as a result. */
  run(): Promise<CaseResult>
}

/**
 * A package's kit: the cases it runs and the categories it records as not applying, each with the
 * reason it can't apply.
 */
export interface Kit {
  readonly cases: readonly Case[]
  readonly skip?: Readonly<Partial<Record<CategoryId, string>>>
}
