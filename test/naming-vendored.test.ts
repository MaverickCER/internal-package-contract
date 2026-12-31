// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The code a consumer carries as a managed copy (COPIES, `sync --add`) is checked by the consumer's own Naming check,
// at the path it is written to, and the consumer may not edit it. So every copy must pass Naming with the standard's
// built-in lists alone: a finding here would fail every consumer that carries the copy.
import { readFileSync } from "node:fs"
import path from "node:path"
import ts from "typescript"
import { describe, expect, it } from "vitest"
import { COPIES } from "../scripts/managed-files/inspect.mjs"
import { PLATFORM_NAMES, VERBS_FILE, readVerbs, scanNamingSource } from "../scripts/naming/scan.mjs"
import { getSourceRoot } from "./support/source-root.js"

// The names are judged in the source as it was written.
const ROOT = getSourceRoot(path.resolve(import.meta.dirname, ".."))
const VERBS = readVerbs(readFileSync(VERBS_FILE, "utf8"))
const CODE_COPIES = COPIES.filter((copy) => /\.[cm]?[jt]sx?$/u.test(copy.to))
// A consumer's scan reads its copy through the consumer's own program, where the copy's dependencies resolve (an ESLint
// rule's visitor keys follow the dependency's listener type). This repository's program stands in for it.
const PROGRAM = ts.createProgram(
  CODE_COPIES.map((copy) => path.join(ROOT, copy.from)),
  {
    allowJs: true,
    noEmit: true,
    skipLibCheck: true,
    target: ts.ScriptTarget.Latest,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    resolveJsonModule: true,
  },
)

describe("the managed copies a consumer carries", () => {
  it("are the code copies COPIES lists, each read from this repository", () => {
    expect(CODE_COPIES.length).toBeGreaterThan(0)
    for (const copy of CODE_COPIES)
      expect(readFileSync(path.join(ROOT, copy.from), "utf8").length, copy.from).toBeGreaterThan(0)
  })

  it.each(CODE_COPIES.map((copy) => [copy.to, copy.from]))(
    "%s (from %s) has no Naming finding at the path a consumer writes it to",
    (to, from) => {
      const findings = scanNamingSource({
        file: to,
        ts,
        verbs: VERBS,
        platformNames: new Set(PLATFORM_NAMES),
        getTypedSource: () => {
          const source = PROGRAM.getSourceFile(path.join(ROOT, from))
          if (source === undefined) throw new Error(`${from} is not in the program`)
          return { source, checker: PROGRAM.getTypeChecker() }
        },
      })
      expect(findings.map(({ line, kind, name }) => `${String(line)} ${kind} ${name}`)).toEqual([])
    },
  )
})
