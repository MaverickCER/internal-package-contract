// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Says what the package that would be published reaches that it must be handed (see
// scripts/ambient/scan.mjs). It serves a build step or a CI job that wants this one answer without
// running the contract. The
// `AmbientCapabilities` check asks the same question inside the contract (checks/ambient-capabilities.ts).
//
//   ambient [--tarball <file.tgz>]

import { inspectAmbient } from "../ambient/inspect.mjs"

/**
 * @param {{ file: string, span: string, capability: string, target: string, reason: string }[]} governed
 * @returns {string} one line per governed span, or nothing.
 */
function getGovernedLines(governed) {
  return governed
    .map(
      ({ file, span, capability, target, reason }) =>
        `[ambient] governed: child-process text, ${file} lines ${span} (${capability}; runs in ${target}): ${reason}\n`,
    )
    .join("")
}

/**
 * @param {object} options
 * @param {readonly string[]} options.argv
 * @param {string} options.cwd - the package's root.
 * @param {{ writeOut: (text: string) => void, writeError: (text: string) => void }} options.io
 * @param {{ inspect?: typeof inspectAmbient }} [options.hooks]
 * @returns {number} the exit code.
 */
export function run({ argv, cwd, io, hooks = {} }) {
  const flag = argv.indexOf("--tarball")
  const report = (hooks.inspect ?? inspectAmbient)({
    cwd,
    tarball: flag === -1 ? undefined : argv[flag + 1],
  })
  switch (report.state) {
    case "exempt":
      io.writeOut("[ambient] this package is private, so nothing it ships is received.\n")
      return 0
    case "clean":
      io.writeOut(
        `[ambient] none of the ${String(report.checked)} shipped file(s) reaches what it must be handed${(report.governed ?? []).length === 0 ? "" : ", outside the governed spans below"}.\n${getGovernedLines(report.governed ?? [])}`,
      )
      return 0
    case "violations":
      io.writeError(
        `[ambient] the package reaches what it must be handed:\n${[
          ...report.violations.map(
            ({ file, capability, hit }) => `- ${file}: ${capability} (${hit})`,
          ),
          ...(report.stale ?? []).map(
            ({ file, span, problem, fix }) =>
              `- stale governed span ${file} ${span}: ${problem} ${fix}`,
          ),
        ].join("\n")}\n${getGovernedLines(report.governed ?? [])}`,
      )
      return 1
    case "misconfigured":
      io.writeError(
        `[ambient] ambientCapabilities in package.json is not valid:\n${report.problems.map((line) => `- ${line}`).join("\n")}\n`,
      )
      return 1
    default:
      io.writeError(`[ambient] ${report.message}\n`)
      return 1
  }
}
