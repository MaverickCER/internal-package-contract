// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * Frozen specs for category 2, resource exhaustion. A spec is data; `buildSized` makes the value, so
 * no megabyte literal is stored.
 */

/** How to build one oversized or deeply nested value. */
export type SizeSpec =
  | {
      readonly kind: "repeat"
      readonly unit: string
      readonly times: number
      readonly prefix?: string
      readonly suffix?: string
    }
  | {
      readonly kind: "balanced"
      readonly open: string
      readonly close: string
      readonly core: string
      readonly times: number
    }
  | { readonly kind: "nest-array"; readonly depth: number }
  | { readonly kind: "nest-object"; readonly depth: number }
  | { readonly kind: "nest-json"; readonly depth: number }
  | { readonly kind: "array-of"; readonly value: string | number | null; readonly length: number }
  | { readonly kind: "sparse-array"; readonly length: number }
  /** Layer `n` holds two references to layer `n - 1`: tiny in memory, `2 ** depth` paths when walked. */
  | { readonly kind: "shared-doubling"; readonly depth: number }
  /** `n` entities each naming the previous one twice, as text: an entity-expansion shaped string. */
  | { readonly kind: "entity-expansion"; readonly layers: number }

/** A named spec. */
export interface SizeCase {
  /** Stable id. */
  readonly id: string
  /** What to build. */
  readonly spec: SizeSpec
  /** The CWE this probes, for the case's sources. */
  readonly cwe: string
}

/**
 * The oversized and deeply nested inputs: long strings of several shapes, 100,000 elements, grammar-shaped inputs (100,000 and 200,001 characters, 50,000 alternations or nested groups), a sparse
 * array of 200 million holes, nesting 5,000 and 100,000 deep, a shared-reference doubling and an
 * entity-expansion text.
 *
 * @example
 * ```ts
 * for (const item of SIZE_CASES) buildSized(item.spec)
 * ```
 */
export const SIZE_CASES: readonly SizeCase[] = Object.freeze(
  (
    [
      { id: "string-1m", spec: { kind: "repeat", unit: "9", times: 1_000_000 }, cwe: "CWE-400" },
      {
        id: "string-100k-open-tags",
        spec: { kind: "repeat", unit: "<a", times: 50_000 },
        cwe: "CWE-400",
      },
      {
        id: "string-100k-commas",
        spec: { kind: "repeat", unit: ",", times: 100_000 },
        cwe: "CWE-400",
      },
      {
        id: "string-100k-dashes",
        spec: { kind: "repeat", unit: "-", times: 100_000 },
        cwe: "CWE-400",
      },
      {
        id: "string-chain-a-a",
        spec: { kind: "repeat", unit: "a-", times: 50_000, suffix: "a" },
        cwe: "CWE-400",
      },
      {
        id: "string-spaces-then-x",
        spec: { kind: "repeat", unit: " ", times: 40_000, suffix: "x" },
        cwe: "CWE-1333",
      },
      {
        id: "string-a-then-bang",
        spec: { kind: "repeat", unit: "a", times: 30_000, suffix: "!" },
        cwe: "CWE-1333",
      },
      { id: "string-200001", spec: { kind: "repeat", unit: "x", times: 200_001 }, cwe: "CWE-400" },
      {
        id: "grammar-100k-names",
        spec: { kind: "repeat", unit: "x", times: 100_000 },
        cwe: "CWE-400",
      },
      {
        id: "grammar-alternation-50k",
        spec: { kind: "repeat", unit: "a | ", times: 50_000, suffix: "b" },
        cwe: "CWE-400",
      },
      {
        id: "grammar-exclusion-50k",
        spec: { kind: "repeat", unit: "a - ", times: 50_000, suffix: "b" },
        cwe: "CWE-400",
      },
      {
        id: "grammar-arrow-20k",
        spec: { kind: "repeat", unit: "a->", times: 20_000, suffix: "b" },
        cwe: "CWE-400",
      },
      {
        id: "grammar-parens-50k",
        spec: { kind: "balanced", open: "(", close: ")", core: "a", times: 50_000 },
        cwe: "CWE-674",
      },
      {
        id: "string-percent-escapes",
        spec: { kind: "repeat", unit: "%41", times: 100_000 },
        cwe: "CWE-400",
      },
      { id: "array-100k", spec: { kind: "array-of", value: 1, length: 100_000 }, cwe: "CWE-770" },
      {
        id: "array-100k-nulls",
        spec: { kind: "array-of", value: null, length: 100_000 },
        cwe: "CWE-770",
      },
      {
        id: "array-sparse-2e8",
        spec: { kind: "sparse-array", length: 200_000_000 },
        cwe: "CWE-770",
      },
      { id: "nest-array-5000", spec: { kind: "nest-array", depth: 5_000 }, cwe: "CWE-674" },
      { id: "nest-object-5000", spec: { kind: "nest-object", depth: 5_000 }, cwe: "CWE-674" },
      { id: "nest-array-100k", spec: { kind: "nest-array", depth: 100_000 }, cwe: "CWE-674" },
      { id: "nest-json-text-100k", spec: { kind: "nest-json", depth: 100_000 }, cwe: "CWE-674" },
      { id: "shared-doubling-40", spec: { kind: "shared-doubling", depth: 40 }, cwe: "CWE-776" },
      { id: "entity-expansion-10", spec: { kind: "entity-expansion", layers: 10 }, cwe: "CWE-776" },
    ] as const satisfies readonly SizeCase[]
  ).map((item) => Object.freeze(item)),
)

/**
 * @param spec - one of `SIZE_CASES`' specs.
 * @returns a fresh value built from the spec.
 * @example
 * ```ts
 * buildSized({ kind: "repeat", unit: "a", times: 3 }) // "aaa"
 * ```
 */
export function buildSized(spec: SizeSpec): unknown {
  switch (spec.kind) {
    case "repeat":
      return `${spec.prefix ?? ""}${spec.unit.repeat(spec.times)}${spec.suffix ?? ""}`
    case "balanced":
      return `${spec.open.repeat(spec.times)}${spec.core}${spec.close.repeat(spec.times)}`
    case "array-of":
      return Array.from({ length: spec.length }, () => spec.value)
    case "sparse-array":
      return new Array<unknown>(spec.length)
    case "nest-array": {
      let node: unknown[] = []
      for (let i = 0; i < spec.depth; i += 1) node = [node]
      return node
    }
    case "nest-object": {
      let node: Record<string, unknown> = {}
      for (let i = 0; i < spec.depth; i += 1) node = { a: node }
      return node
    }
    case "nest-json":
      return `${"[".repeat(spec.depth)}${"]".repeat(spec.depth)}`
    case "shared-doubling": {
      let layer: unknown[] = []
      for (let i = 0; i < spec.depth; i += 1) layer = [layer, layer]
      return layer
    }
    case "entity-expansion": {
      let text = "x"
      let declarations = ""
      for (let i = 1; i <= spec.layers; i += 1)
        declarations += `<!ENTITY e${String(i)} "&e${String(i - 1)};&e${String(i - 1)};">`
      text = `<!DOCTYPE d [<!ENTITY e0 "${text}">${declarations}]><d>&e${String(spec.layers)};</d>`
      return text
    }
  }
}
