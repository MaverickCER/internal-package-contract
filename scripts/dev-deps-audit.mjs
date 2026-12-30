// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The `npm audit` runs behind the `SecurityDevDeps` check, apart from their entry point
// (audit-dev-deps.mjs) so they can be tested without a registry. `npm audit` exits non-zero
// whenever it finds anything, so its exit code is not an error here. A spawn failure, output that is not
// JSON and JSON that is no report of an audit that ran are, and each fails the check.
import { RUNTIME_AUDIT, WHOLE_TREE_AUDIT, getAuditProblem } from "./npm-audit.mjs"

/**
 * @typedef {(command: string, args: string[], options: object) => { error?: Error & { code?: string }, stdout?: string, stderr?: string }} Spawn
 */

/**
 * Runs one `npm audit --json` and parses it. `npm audit` exits non-zero whenever it finds anything, so
 * the exit code is not an error signal; a spawn failure, unparseable output or a report that checked nothing is.
 * @param {Spawn} spawn
 * @param {readonly string[]} args - npm's arguments: `RUNTIME_AUDIT` or `WHOLE_TREE_AUDIT`.
 * @returns {{ value: object } | { error: string }}
 */
export function audit(spawn, args) {
  const result = spawn("npm", [...args], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  })
  if (result.error) {
    return { error: `${result.error.code ?? "spawn error"}: ${result.error.message}` }
  }
  let value
  try {
    value = JSON.parse(result.stdout)
  } catch {
    return {
      error: `npm ${args.join(" ")} did not print JSON: ${(result.stderr || result.stdout || "").slice(0, 300)}`,
    }
  }
  const problem = getAuditProblem(value, args)
  return problem === undefined ? { value } : { error: problem }
}

/**
 * The whole-tree audit and the production-only audit, as the envelope the check reads.
 * @param {Spawn} spawn
 * @returns {{ ok: true, all: object, production: object } | { ok: false, error: string }}
 */
export function auditBothTrees(spawn) {
  const all = audit(spawn, WHOLE_TREE_AUDIT)
  const production = audit(spawn, RUNTIME_AUDIT)
  const failed = all.error ?? production.error
  return failed === undefined
    ? { ok: true, all: all.value, production: production.value }
    : { ok: false, error: failed }
}
