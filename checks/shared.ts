// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * Helpers the checks share. Where this package's bundled `config/` lives. How a check picks the
 * package's own tool config over the bundled one. How a failing check reads a tool's own error.
 *
 * `resolveConfig` decides at contract-assembly time, with the package as the working directory, so
 * the chosen path is baked into a check's `run`. `wrapWithErrorHeadline` makes a failure lead with the
 * error the tool died with. The cause is then not buried under "output could not be parsed".
 * `parseToolEnvelope` fails a check closed when its script did not finish or printed no `{ ok }`
 * JSON. repo-contract keeps the equivalents private, so the few lines each are kept here.
 */
import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import type { CheckDefinitionConfig, CheckEvidence, PolicyResult } from "repo-contract"

/** This package's own root, from `checks/shared.ts` -> `..`. */
export const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")

/** Absolute path to a file under this package's bundled `config/` directory. */
export function resolveBundledConfig(relPath: string): string {
  return path.join(PACKAGE_ROOT, "config", relPath)
}

/**
 * The consumer's own config for a tool if one exists in `process.cwd()`, else the
 * bundled default. It resolves at contract-assembly time, when `contract.ts` is evaluated with the
 * consumer repo as cwd. So the chosen path is baked into a check's `run`.
 * @param consumerCandidates - config filenames to look for in the consumer repo, in priority order.
 * @param bundledRelPath - path under `config/` to fall back to.
 * @returns the absolute config path and whether it is the bundled default.
 */
export function resolveConfig(
  consumerCandidates: readonly string[],
  bundledRelPath: string,
): { readonly path: string; readonly isBundled: boolean } {
  const own = findFirstExisting(consumerCandidates)
  return own
    ? { path: path.join(process.cwd(), own), isBundled: false }
    : { path: resolveBundledConfig(bundledRelPath), isBundled: true }
}

/** stdout + stderr, trimmed and joined: for surfacing a tool's own error text in a rationale. */
export function combineOutput(result: CheckEvidence): string {
  return [result.stdout.trim(), result.stderr.trim()].filter((s) => s.length > 0).join("\n")
}

/** What a tool prints when it dies: `Error: ...`, `ConfigError: ...`, `Error [ERR_MODULE_NOT_FOUND]: ...`. */
const ERROR_LINE = /^[A-Za-z]*Error(?:\s\[\w+\])?: .+$/m

/**
 * @param result - a check's raw execution evidence.
 * @returns the first line on stderr that reads as an error a tool died with, or `undefined`.
 */
export function formatCrashLine(result: CheckEvidence): string | undefined {
  return ERROR_LINE.exec(result.stderr)?.[0]
}

/** Starts a rationale that says a tool produced nothing usable, whatever the reason. */
const NOTHING_USABLE = /could not be parsed|did not evaluate|produced no output|exited \d+/i

/**
 * Makes a failing check lead with the error its tool died with. A tool that crashes before it
 * prints leaves a stack trace under a headline that blames something else. Examples: "output could
 * not be parsed as JSON", "exited 1". The cause then sits tens of lines down. The whole original
 * rationale, stack included, follows the headline, because the stack is what debugging needs.
 * @param checks - a set of check definitions, keyed by id.
 * @returns the same checks, each policy's failure led by the error when one is on stderr.
 */
export function wrapWithErrorHeadline<T extends Record<string, CheckDefinitionConfig>>(
  checks: T,
): T {
  return Object.fromEntries(
    Object.entries(checks).map(([id, definition]) => [
      id,
      {
        ...definition,
        policy: async (context: Parameters<CheckDefinitionConfig["policy"]>[0]) => {
          const verdict = await definition.policy(context)
          const crash = formatCrashLine(context.result)
          if (
            verdict.outcome !== "fail" ||
            crash === undefined ||
            !NOTHING_USABLE.test(verdict.rationale.split("\n")[0] ?? "") ||
            verdict.rationale.split("\n")[0]?.includes(crash)
          ) {
            return verdict
          }
          return {
            ...verdict,
            rationale: `${id}: the tool stopped with an error before it produced a result: ${crash}\n${verdict.rationale}`,
          }
        },
      },
    ]),
  ) as T
}

/** What to do when a tool printed something that is not the JSON its check reads. */
export const PARSE_NEXT_STEP =
  " Fix what the tool printed, shown below or in its log under reports/contract/logs/, then run the check again."

/**
 * The rationale for a tool whose output is not the JSON its check reads.
 * @param prefix - everything before "output could not be parsed as JSON."
 * @param printed - what the tool printed, appended on its own lines.
 * @param detail - text between the sentence and its next step, when the caller has some.
 * @param hint - a check-specific first step, such as a command to run by hand, starting with a space.
 * @returns the rationale, ending with the next step.
 */
export function formatUnparseableJson(
  prefix: string,
  printed: string,
  detail = "",
  hint = "",
): string {
  return `${prefix} output could not be parsed as JSON.${detail}${hint}${PARSE_NEXT_STEP}${printed ? `\n${printed}` : ""}`
}

/**
 * Why a check that should have printed one JSON document did not. A script that throws before it prints
 * leaves a stack trace on stderr and nothing on stdout. Calling that "output could not be parsed as
 * JSON" sends the reader to the wrong place. So the first line of the error leads when there is
 * one.
 * @param prefix - everything before the reason, for example `"ApiContract:"`.
 * @param result - the check's raw execution evidence.
 * @param hint - a check-specific first step for unparseable output, starting with a space.
 * @returns the rationale: the error that stopped the check when stderr has one, else the unparseable-output text, then whatever the tool printed.
 */
export function formatUnparseableRationale(
  prefix: string,
  result: CheckEvidence,
  hint = "",
): string {
  const printed = combineOutput(result)
  const crash = formatCrashLine(result)
  const head =
    crash === undefined
      ? formatUnparseableJson(`${prefix} check`, "", "", hint)
      : `${prefix} the check stopped with an error before it produced a result: ${crash}. Fix that error, then run the check again.`
  return `${head}${printed ? `\n${printed}` : ""}`
}

/** A non-`completed` terminal status (timeout, signal, spawn error): the process never ran to its own exit, so its exit code means nothing. */
export function describeAbnormalTermination(
  result: CheckEvidence,
  tool: string,
): string | undefined {
  if (result.status === "completed") return undefined
  if (result.status === "spawn_error") {
    return `${tool} could not be spawned (${result.spawnErrorCode ?? "spawn error"}): ${result.spawnError ?? "unknown error"}. Is it installed?`
  }
  return `${tool} did not run to completion (status: ${result.status}).`
}

/** The consumer's `package.json` `scripts`, read fresh from `process.cwd()`. `{}` if it can't be read. */
export function readConsumerScripts(): Readonly<Record<string, string>> {
  try {
    // Stryker disable next-line StringLiteral: an equivalent mutant -- `readFileSync(path, "")`
    // returns a Buffer instead of a string, but `JSON.parse` coerces any non-string argument via
    // its default (utf8) `toString()`, which produces byte-for-byte the same text `"utf8"` would
    // have decoded. Hand-verified: forcing this to `""` leaves every test in shared.test.ts
    // passing unchanged.
    const raw = readFileSync(path.join(process.cwd(), "package.json"), "utf8")
    const parsed = JSON.parse(raw) as { scripts?: Record<string, string> }
    return parsed.scripts ?? {}
  } catch {
    return {}
  }
}

/** Whether the consumer defines an npm script by this name. */
export function getHasScript(name: string): boolean {
  return typeof readConsumerScripts()[name] === "string"
}

/** First existing path (relative to `process.cwd()`) from `candidates`, or `undefined`. */
export function findFirstExisting(candidates: readonly string[]): string | undefined {
  return candidates.find((candidate) => existsSync(path.join(process.cwd(), candidate)))
}

/**
 * Interprets a check's raw evidence as a `{ ok: boolean, ... }`-shaped JSON envelope emitted by
 * its own small wrapper script (`DOCS_LINKS_CHECK`'s and `DOCS_FRAGMENTS_CHECK`'s shared shape). It fails closed
 * on abnormal termination or unparseable output before the caller ever sees a value. So both
 * checks' own `policy` reduces to interpreting an already-well-formed envelope.
 * @param result - the check's raw execution evidence.
 * @param tool - the underlying tool name, for `describeAbnormalTermination`'s own "is it installed?" rationale.
 * @param rationalePrefix - everything before "output could not be parsed as JSON." in the unparseable-output rationale (e.g. `"Docs (links): linkinator"` or `"Docs (fragments):"`).
 * @returns the parsed envelope, or the `fail` `PolicyResult` the caller should return verbatim.
 */
export function parseToolEnvelope<T extends { readonly ok: boolean }>(
  result: CheckEvidence,
  tool: string,
  rationalePrefix: string,
):
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly result: PolicyResult } {
  const terminated = describeAbnormalTermination(result, tool)
  if (terminated) return { ok: false, result: { outcome: "fail", rationale: terminated } }

  const parsed: unknown = result.output?.success ? result.output.value : undefined
  if (!parsed || typeof parsed !== "object" || !("ok" in parsed)) {
    const printed = combineOutput(result)
    return {
      ok: false,
      result: {
        outcome: "fail",
        rationale: formatUnparseableJson(rationalePrefix, printed),
      },
    }
  }

  return { ok: true, value: parsed as T }
}

/** The environment a check judges by: the consumer passes it in; shipped code never reads `process.env`. */
export type Env = Readonly<Record<string, string | undefined>>
