// Property-based tests (fast-check) for two parsers that read text this package does not control: the Markdown fence
// reader DocumentedImports uses, and the license evaluation the Licenses check runs on every dependency's metadata.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import path from "node:path"
import * as fc from "fast-check"
import { describe, expect, it } from "vitest"
import { getFenceBlocks } from "../scripts/documented-imports.mjs"
import { evaluateLicenses } from "../scripts/licenses.mjs"

const REQUIRE = createRequire(import.meta.url)
const OSI = new Set(REQUIRE("spdx-osi") as string[])

/** A reader written from the rule, character by character and without a regular expression, to compare against. */
function getReferenceFenceBlocks(
  text: string,
): { open: number; before: boolean; lines: number[] }[] {
  const blocks: { open: number; before: boolean; lines: number[] }[] = []
  let fence: string | undefined
  const lines = text.split("\n")
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? ""
    let indent = 0
    while (indent < line.length && (line[indent] === " " || line[indent] === "\t")) indent += 1
    let marker: string | undefined
    let info = ""
    const first = line[indent]
    if (indent <= 3 && (first === "`" || first === "~")) {
      let end = indent
      while (line[end] === first) end += 1
      if (end - indent >= 3) marker = line.slice(indent, end)
      info = line.slice(end)
    }
    if (fence === undefined) {
      if (marker !== undefined) {
        fence = marker
        blocks.push({ open: index + 1, before: info.split(/\s/u).includes("before"), lines: [] })
      }
      continue
    }
    if (
      marker !== undefined &&
      marker[0] === fence[0] &&
      marker.length >= fence.length &&
      line.trim() === marker
    ) {
      fence = undefined
      continue
    }
    blocks.at(-1)?.lines.push(index + 1)
  }
  return blocks
}

const getAsPlain = (blocks: ReturnType<typeof getFenceBlocks>) =>
  blocks.map((block) => ({ open: block.open, before: block.before, lines: [...block.lines] }))

describe("getFenceBlocks (property)", () => {
  it("agrees with a character-by-character reader on any mix of fences, tildes, spaces, tabs and text", async () => {
    await fc.assert(
      fc.property(
        fc
          .array(fc.constantFrom("`", "~", " ", "\t", "a", "b", "\n"), { maxLength: 400 })
          .map((chars) => chars.join("")),
        (text) => {
          expect(getAsPlain(getFenceBlocks(text))).toEqual(getReferenceFenceBlocks(text))
        },
      ),
      { numRuns: 300 },
    )
  })

  it("finds exactly the blocks a document is built from, whatever lines they hold", async () => {
    const prose = fc
      .array(fc.constantFrom("a", "b", " ", ".", "#", "-"), { maxLength: 20 })
      .map((chars) => `x${chars.join("")}`)
    const block = fc.record({
      char: fc.constantFrom("`", "~"),
      length: fc.integer({ min: 3, max: 6 }),
      indent: fc.integer({ min: 0, max: 3 }),
      closeExtra: fc.integer({ min: 0, max: 2 }),
      before: fc.boolean(),
      // Lines inside: prose, a fence of the other character, and a fence of the same character that is too short.
      body: fc.array(fc.oneof(prose, fc.constant("OTHER"), fc.constant("SHORT")), { maxLength: 6 }),
    })
    await fc.assert(
      fc.property(fc.array(fc.oneof(prose, block), { maxLength: 8 }), (parts) => {
        const lines: string[] = []
        const expected: { open: number; before: boolean; lines: number[] }[] = []
        for (const part of parts) {
          if (typeof part === "string") {
            lines.push(part)
            continue
          }
          const marker = part.char.repeat(part.length)
          const other = (part.char === "`" ? "~" : "`").repeat(3)
          lines.push(`${" ".repeat(part.indent)}${marker}${part.before ? "ts before" : "ts"}`)
          const entry = { open: lines.length, before: part.before, lines: [] as number[] }
          for (const line of part.body) {
            lines.push(line === "OTHER" ? other : line === "SHORT" ? part.char.repeat(2) : line)
            entry.lines.push(lines.length)
          }
          lines.push(
            `${" ".repeat(part.indent)}${part.char.repeat(part.length + part.closeExtra)}  `,
          )
          expected.push(entry)
        }
        expect(getAsPlain(getFenceBlocks(lines.join("\n")))).toEqual(expected)
      }),
      { numRuns: 200 },
    )
  })
})

const IDS = [
  "MIT",
  "Apache-2.0",
  "ISC",
  "BSD-3-Clause",
  "GPL-3.0-only",
  "WTFPL",
  "CC-BY-4.0",
  "LicenseRef-Own",
]
type Expr = string | { op: "OR" | "AND"; left: Expr; right: Expr }
const EXPR: fc.Arbitrary<Expr> = fc.letrec<{ e: Expr }>((tie) => ({
  e: fc.oneof(
    { depthSize: "small", withCrossShrink: true },
    fc.constantFrom(...IDS),
    fc.record({
      op: fc.constantFrom("OR" as const, "AND" as const),
      left: tie("e"),
      right: tie("e"),
    }),
  ),
})).e
const render = (e: Expr): string =>
  typeof e === "string" ? e : `(${render(e.left)} ${e.op} ${render(e.right)})`
const getAllowed = (e: Expr): boolean =>
  typeof e === "string"
    ? OSI.has(e)
    : e.op === "OR"
      ? getAllowed(e.left) || getAllowed(e.right)
      : getAllowed(e.left) && getAllowed(e.right)

describe("evaluateLicenses (property)", () => {
  it("under OSI approval, flags exactly the production packages whose expression the OSI list does not satisfy, once each", async () => {
    const entry = fc.record({
      name: fc.constantFrom("a", "b", "c", "d"),
      version: fc.constantFrom("1.0.0", "2.0.0"),
      license: EXPR,
      dev: fc.boolean(),
    })
    await fc.assert(
      fc.property(fc.array(entry, { maxLength: 8 }), (entries) => {
        const cwd = mkdtempSync(path.join(tmpdir(), "ipc-licenses-property-"))
        try {
          const packages: Record<string, unknown> = { "": { name: "root", version: "1.0.0" } }
          const firstSeen = new Map<string, { license: string; dev: boolean }>()
          entries.forEach((item, index) => {
            // Each entry at its own path, so one name and version can appear twice, as nested copies do.
            const key = `node_modules/holder-${String(index)}/node_modules/${item.name}`
            const license = render(item.license)
            packages[key] = { version: item.version, license, ...(item.dev ? { dev: true } : {}) }
            mkdirSync(path.join(cwd, key), { recursive: true })
            writeFileSync(
              path.join(cwd, key, "package.json"),
              JSON.stringify({ name: item.name, version: item.version, license }),
            )
            const id = `${item.name}@${item.version}`
            if (!item.dev && !firstSeen.has(id)) firstSeen.set(id, { license, dev: item.dev })
          })
          writeFileSync(
            path.join(cwd, "package-lock.json"),
            JSON.stringify({ lockfileVersion: 3, packages }),
          )
          const result = evaluateLicenses(cwd, {
            licenses: { osi: true },
            packages: {},
            corrections: false,
          })
          expect(result.evaluated).toBe(firstSeen.size)
          const flagged = result.unapproved.map(
            ({ name, version, license }) => `${name}@${version}: ${String(license)}`,
          )
          const byExpression = new Map(entries.map((item) => [render(item.license), item.license]))
          const expected = [...firstSeen.entries()]
            .filter(([, value]) => !getAllowed(byExpression.get(value.license) as Expr))
            .map(([id, value]) => `${id}: ${value.license}`)
          expect([...flagged].sort()).toEqual([...expected].sort())
          const names = result.unapproved.map(({ name }) => name)
          expect(names).toEqual([...names].sort((left, right) => left.localeCompare(right)))
        } finally {
          rmSync(cwd, { recursive: true, force: true })
        }
      }),
      { numRuns: 60 },
    )
  })
})
