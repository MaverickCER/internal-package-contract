// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * `AmbientCapabilities`: the package that would be published reaches no filesystem, process or
 * environment its caller did not hand it.
 *
 * Reads: the tarball `npm pack` would publish, unpacked and scanned by
 * `scripts/check-ambient-capabilities.mjs` and `scripts/ambient/scan.mjs`. The rules come from
 * package.json's `"internal-package-contract"."ambientCapabilities"`: what must not be reached, and
 * which entry points may. The tarball is what a consumer receives, and what a bundler may have
 * pulled more code into.
 *
 * Fails on a shipped file that reaches a forbidden capability, also when the name is built from
 * literal pieces (concatenation, template parts, `String.fromCharCode`, a bracket access or computed
 * property with a literal key). Fails on a forbidden dependency in package.json. Fails on an invalid `ambientCapabilities` setting, and when the tarball cannot be
 * packed or unpacked. Never warns. Passes for a private package, which publishes nothing.
 *
 * Exceptions: none in a registry. An entry point that must reach a capability (a `bin`, an export
 * such as `./node`) is listed under `"ambientCapabilities"."<capability>"`. Text a child process runs
 * (a `node -e` script handed to spawn, a CI runner template) is a governed span under
 * `"ambientCapabilities"."governedText"`: a file, a line range or a marker comment pair, the
 * capability, the target process and a reason. The result lists each span as "governed:
 * child-process text" with its file, lines and reason; a span is never skipped silently and never
 * counts as scanned clean. A span that matches no file or holds no read of its capability fails as
 * stale, with the fix.
 *
 * Not in the standard set: a package turns it on by name (`add check AmbientCapabilities`). It then
 * waits on `Tests`, so the build it packs is done.
 *
 * Limit: a textual scan. It catches a literal `require("child_process")` or `process.env`, and the
 * same name joined from literals; a name that comes from a variable or a call is out of reach, and it
 * cannot show that no indirect route exists.
 */
import path from "node:path"
import type { CheckDefinitionConfig, PolicyResult } from "repo-contract"
import { CWE_UNTRUSTWORTHY_COMPONENT, formatCweSuffix } from "./cwe.js"
import { PACKAGE_ROOT, parseToolEnvelope } from "./shared.js"

const SCRIPT_PATH = path.join(PACKAGE_ROOT, "scripts", "check-ambient-capabilities.mjs")

interface AmbientReport {
  readonly ok: boolean
  readonly state: "exempt" | "misconfigured" | "unpacked" | "clean" | "violations"
  readonly checked?: number
  readonly problems?: readonly string[]
  readonly message?: string
  readonly violations?: readonly { file: string; capability: string; hit: string }[]
  readonly governed?: readonly GovernedSpan[]
  readonly stale?: readonly StaleSpan[]
}

interface GovernedSpan {
  readonly file: string
  readonly span: string
  readonly capability: string
  readonly target: string
  readonly reason: string
}

interface StaleSpan {
  readonly file: string
  readonly span: string
  readonly problem: string
  readonly fix: string
}

/** One line for each governed span: never hidden, and never counted as scanned clean. */
function getGovernedLines(governed: readonly GovernedSpan[]): string[] {
  return governed.map(
    ({ file, span, capability, target, reason }) =>
      `governed: child-process text - ${file} lines ${span} (${capability}; runs in ${target}) - ${reason}`,
  )
}

const WHAT: Record<string, string> = {
  child_process: "starts a process itself",
  fs: "reaches the filesystem itself",
  env: "reads the environment itself",
  dependencies: "depends on a package it must not",
}

/** @returns the `AmbientCapabilities` check. */
export function createAmbientCapabilitiesCheck(): CheckDefinitionConfig {
  return {
    run: ["node", SCRIPT_PATH],
    output: { format: "json" },
    policy: ({ result }): PolicyResult => {
      const envelope = parseToolEnvelope<AmbientReport>(
        result,
        "check-ambient-capabilities",
        "AmbientCapabilities:",
      )
      if (!envelope.ok) return envelope.result
      const {
        state,
        checked = 0,
        problems = [],
        message = "",
        violations = [],
        governed = [],
        stale = [],
      } = envelope.value
      switch (state) {
        case "exempt":
          return {
            outcome: "pass",
            rationale:
              "AmbientCapabilities: this package is private, so nothing it ships is received.",
          }
        case "clean":
          return {
            outcome: "pass",
            rationale:
              governed.length === 0
                ? `AmbientCapabilities: none of the ${String(checked)} shipped file(s) reaches a capability the package must be handed, and no forbidden dependency is declared.`
                : [
                    `AmbientCapabilities: none of the ${String(checked)} shipped file(s) reaches a capability the package must be handed outside the ${String(governed.length)} governed span(s) below, and no forbidden dependency is declared. The governed spans are not scanned clean: each is text a child process runs, held to its reason.`,
                    ...getGovernedLines(governed),
                  ].join("\n"),
          }
        case "misconfigured":
          return {
            outcome: "fail",
            rationale: [
              'AmbientCapabilities: "internal-package-contract"."ambientCapabilities" in package.json is not valid. Fix each entry:',
              ...problems.map((line) => `- ${line}`),
            ].join("\n"),
          }
        case "unpacked":
          return {
            outcome: "fail",
            rationale: `AmbientCapabilities: ${message} Fix that, then run the check again.`,
          }
        default:
          return {
            outcome: "fail",
            rationale: [
              `AmbientCapabilities: the package that would be published reaches what it must be handed (${String(violations.length + stale.length)} finding(s)):`,
              ...violations.map(
                ({ file, capability, hit }) =>
                  `- ${file}${capability === "dependencies" ? formatCweSuffix([CWE_UNTRUSTWORTHY_COMPONENT]) : ""} ${WHAT[capability] ?? capability} (${hit}). Pass it in from the caller, or list this entry point under "ambientCapabilities"."${capability}".`,
              ),
              ...stale.map(
                ({ file, span, problem, fix }) =>
                  `- stale governed span ${file} ${span}: ${problem} ${fix}`,
              ),
              ...getGovernedLines(governed),
            ].join("\n"),
          }
      }
    },
  }
}
