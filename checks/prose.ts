// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * `Prose`: no em-dash and no ` -- ` dash substitute in the prose the package writes, no history word in its
 * documents and no legal claim in any of its text.
 *
 * Reads, through `scripts/check-prose.mjs` and `scripts/prose.mjs`: every tracked Markdown file
 * outside code blocks, code spans and HTML comments. Also the comments in TypeScript and JavaScript
 * files, and full-line comments in YAML and shell files. Code, strings and tool directives
 * (ESLint's
 * `-- reason` syntax among them) are never read as prose.
 *
 * Fails on any such dash, listing every one by `file:line`. Fails on "no longer", "now", "still" or "before this"
 * in a Markdown document (repo text states what is true of the package, not what changed; the `.changeset/` notes
 * and the ASVS tables are not read for these), and on "certified", "compliant", "guarantees" or "verified by a
 * third party" in any prose read, outside a negation ("not certified") or quotes. Fails when the scan cannot list the
 * tracked files, and when it read 0 files. Never warns.
 *
 * Exceptions: none. Use a period, colon, semicolon, comma or parentheses instead.
 *
 * Not read: `CHANGELOG.md` and decision records (history), `CODE_OF_CONDUCT.md` (third-party text),
 * declaration files, and anything under `node_modules` or a fixtures directory. Generated files are
 * not read either: `docs/api-report/`, `docs/api/` and `BENCHMARKS.md`. Nor is any file whose first
 * ten lines say "GENERATED FILE", "Machine-generated", "@generated" or "do not edit by hand".
 *
 * Runs in the consumer `contract` job, in both git hooks, and in IPC's own self-contract.
 *
 * Limit: it judges one punctuation habit, not whether the writing is clear. Sentence length and the
 * rest of the writing rules stay a review concern.
 */
import path from "node:path"
import type { CheckDefinitionConfig, PolicyResult } from "repo-contract"
import { PACKAGE_ROOT, parseToolEnvelope } from "./shared.js"

const SCRIPT_PATH = path.join(PACKAGE_ROOT, "scripts", "check-prose.mjs")
interface ProseReport {
  readonly ok: boolean
  readonly files?: number
  readonly findings?: readonly { readonly file: string; readonly line: number }[]
  readonly words?: readonly {
    readonly file: string
    readonly line: number
    readonly kind: "history" | "legal"
  }[]
  readonly error?: string
}

/** @returns the `Prose` check. */
export function createProseCheck(): CheckDefinitionConfig {
  return {
    run: ["node", SCRIPT_PATH],
    output: { format: "json" },
    policy: ({ result }): PolicyResult => {
      const envelope = parseToolEnvelope<ProseReport>(result, "check-prose", "Prose:")
      if (!envelope.ok) return envelope.result
      const report = envelope.value
      if (!report.ok) {
        return {
          outcome: "fail",
          rationale: `Prose: scan failed: ${report.error ?? "unknown error"}. Fix that, then run the check again.`,
        }
      }
      if ((report.files ?? 0) === 0) {
        return {
          outcome: "fail",
          rationale:
            "Prose: read 0 files, so no prose was checked. It reads the Markdown and code files git tracks; `git add` the package's files (a new repository tracks none), then run the check again.",
        }
      }
      const findings = report.findings ?? []
      const words = report.words ?? []
      if (findings.length === 0 && words.length === 0) {
        return {
          outcome: "pass",
          rationale: `Prose: no em-dash or " -- " in the prose of ${String(report.files)} file(s).`,
        }
      }
      const getSection = (head: string, lines: readonly string[]): string[] => [
        head,
        ...lines.map((line) => `- ${line}`),
      ]
      const getOfKind = (kind: "history" | "legal"): string[] =>
        words.filter((w) => w.kind === kind).map((w) => `${w.file}:${String(w.line)}`)
      const history = getOfKind("history")
      const legal = getOfKind("legal")
      return {
        outcome: "fail",
        rationale: [
          ...(findings.length === 0
            ? []
            : getSection(
                `Prose: ${String(findings.length)} line(s) use an em-dash or " -- " as punctuation. Use a period, colon, semicolon, comma or parentheses:`,
                findings.map((f) => `${f.file}:${String(f.line)}`),
              )),
          ...(history.length === 0
            ? []
            : getSection(
                `Prose: ${String(history.length)} line(s) of documents say "no longer", "now", "still" or "before this". Write what is true of the package, not what changed or what holds for now:`,
                history,
              )),
          ...(legal.length === 0
            ? []
            : getSection(
                `Prose: ${String(legal.length)} line(s) say "certified", "compliant", "guarantees" or "verified by a third party". Write what the package checks or follows instead, such as "defaults follow <source>":`,
                legal,
              )),
        ].join("\n"),
      }
    },
  }
}
