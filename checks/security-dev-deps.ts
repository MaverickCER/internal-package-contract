// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * `SecurityDevDeps`: the development and CI tooling carries no critical advisory, and every lower
 * one is visible.
 *
 * Reads: `npm audit --json` for the whole tree and `npm audit --omit=dev --json`, through
 * `scripts/audit-dev-deps.mjs`. An advisory present in the first and absent from the second is
 * reachable only through development dependencies. That tooling runs in CI with repository
 * credentials, so it is not left to Dependabot alone.
 *
 * Fails on a `critical` development-only advisory. Any other one passes while it is inside the
 * remediation time frame SECURITY.md gives its severity ({@link REMEDIATION_DAYS}), counted from the
 * day this check first saw it, and fails after. Every one is listed with its due day. Fails when either
 * audit could not run, print JSON or check anything, such as when the registry cannot be reached. Never warns.
 *
 * Writes: {@link DEV_ADVISORIES_PATH}, the day each advisory was first seen. Commit it, so CI counts from
 * the same day. An entry may carry a `reviewed` record, written by hand: the advisory ids and copies npm audit
 * reported, why the advisory stays and what sends it back for review ({@link AdvisoryReview}). The check keeps it,
 * lists its reason, and fails when npm audit reports an advisory or a copy the review does not name. A review never
 * extends the frame. Exceptions: none in a registry. Update the dependency, or pin a fixed version with an
 * `overrides` entry.
 *
 * Runs in the consumer `contract` job, in both git hooks, and in IPC's own self-contract.
 */
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs"
import path from "node:path"
import type { CheckDefinitionConfig, PolicyResult } from "repo-contract"
import { REMEDIATION_DAYS, getIsRealDay, computeRemediationDue } from "./remediation.js"
import { CWE_VULNERABLE_COMPONENT, formatCweSuffix } from "./cwe.js"
import { PACKAGE_ROOT, parseToolEnvelope } from "./shared.js"
import { writeFileAtomic } from "../scripts/write-file-atomic.mjs"

const SCRIPT_PATH = path.join(PACKAGE_ROOT, "scripts", "audit-dev-deps.mjs")

interface AuditReport {
  readonly vulnerabilities?: Record<
    string,
    {
      readonly severity?: string
      readonly range?: string
      readonly via?: readonly unknown[]
      readonly nodes?: readonly unknown[]
    }
  >
}
type ToolResult =
  | { readonly ok: true; readonly all: AuditReport; readonly production: AuditReport }
  | { readonly ok: false; readonly error: string }

const BLOCKING = new Set(["critical"])

/**
 * The advisories reachable only through development dependencies.
 * @param all - `npm audit --json` for the whole tree.
 * @param production - `npm audit --omit=dev --json`.
 * @returns One entry per package present in `all` and absent from `production`, most severe first.
 * @internal Exported for direct unit coverage.
 */
export function listDevOnlyFindings(
  all: AuditReport,
  production: AuditReport,
): readonly { readonly name: string; readonly severity: string; readonly range: string }[] {
  const shipped = new Set(Object.keys(production.vulnerabilities ?? {}))
  const rank = (severity: string): number =>
    ["critical", "high", "moderate", "low", "info"].indexOf(severity)
  return Object.entries(all.vulnerabilities ?? {})
    .filter(([name]) => !shipped.has(name))
    .map(([name, vulnerability]) => ({
      name,
      severity: typeof vulnerability.severity === "string" ? vulnerability.severity : "unknown",
      range: typeof vulnerability.range === "string" ? vulnerability.range : "unknown",
    }))
    .sort((a, b) => {
      const byRank =
        (rank(a.severity) === -1 ? 99 : rank(a.severity)) -
        (rank(b.severity) === -1 ? 99 : rank(b.severity))
      return byRank !== 0 ? byRank : a.name.localeCompare(b.name)
    })
}

/** Where the check keeps the day it first saw each development-only advisory. Commit it. */
export const DEV_ADVISORIES_PATH = ".repo-contract/dev-advisories.json"

/**
 * A person's review of a package's advisories, kept in {@link DEV_ADVISORIES_PATH} by hand: what npm audit reported
 * when it was read, why it stays, and what to watch for. The check keeps it, and fails when npm audit reports another
 * advisory or another copy of the package, so a new one never passes under an old review.
 */
export interface AdvisoryReview {
  /** The advisory ids (GHSA-…) npm audit names for the package, or for a package that has none of its own, the packages it inherits them from. */
  readonly via: readonly string[]
  /** Where each copy of the package sits, as npm audit's `nodes` gives them. */
  readonly nodes: readonly string[]
  /** Why the advisory stays, with the path that reaches it. */
  readonly reason: string
  /** What sends it back for review before its frame ends. */
  readonly recheck: string
}

/** One development-only advisory, the day this check first saw it, and a person's review of it, if any. */
export interface DetectedAdvisory {
  readonly package: string
  readonly severity: string
  readonly range: string
  readonly detected: string
  readonly reviewed?: AdvisoryReview
}

/**
 * What npm audit names as the cause of a package's advisories, and where its copies sit.
 * @param all - `npm audit --json` for the whole tree.
 * @param name - the package.
 * @returns the advisory ids (the last part of each advisory URL) or inherited package names, and the copies, each
 * sorted and without repeats.
 * @internal Exported for direct unit coverage.
 */
export function findAuditCauses(
  all: AuditReport,
  name: string,
): { readonly via: readonly string[]; readonly nodes: readonly string[] } {
  const vulnerability = all.vulnerabilities?.[name]
  const getSorted = (items: readonly string[]) => [...new Set(items)].sort()
  const via = (vulnerability?.via ?? []).map((cause) => {
    if (typeof cause === "string") return cause
    const url = (cause as { url?: unknown } | null)?.url
    return typeof url === "string" ? (url.split("/").pop() ?? url) : JSON.stringify(cause)
  })
  const nodes = (vulnerability?.nodes ?? []).filter(
    (node): node is string => typeof node === "string",
  )
  return { via: getSorted(via), nodes: getSorted(nodes) }
}

/**
 * @param value - an entry's `reviewed` field.
 * @returns whether it is a well-formed review.
 */
const getIsReview = (value: unknown): value is AdvisoryReview => {
  // `Object` gives null no fields, so a review that is not an object fails the field list below.
  const record = Object(value) as Record<string, unknown>
  const getTexts = (list: unknown) =>
    Array.isArray(list) &&
    list.length > 0 &&
    list.every((item) => typeof item === "string" && item !== "")
  return (
    Object.keys(record).sort().join(",") === "nodes,reason,recheck,via" &&
    getTexts(record["via"]) &&
    getTexts(record["nodes"]) &&
    typeof record["reason"] === "string" &&
    record["reason"] !== "" &&
    typeof record["recheck"] === "string" &&
    record["recheck"] !== ""
  )
}

/**
 * Reads the first-seen file.
 * @param text - its text, or undefined when there is none.
 * @param today - YYYY-MM-DD; a first-seen day after it is refused, since it would never come due.
 * @returns the advisories it holds, or the problem to report.
 * @internal Exported for direct unit coverage.
 */
export function readDetected(
  text: string | undefined,
  today: string,
):
  | { readonly ok: true; readonly advisories: readonly DetectedAdvisory[] }
  | { readonly ok: false; readonly error: string } {
  if (text === undefined) return { ok: true, advisories: [] }
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return {
      ok: false,
      error: `${DEV_ADVISORIES_PATH} is not JSON. Delete it; the next run writes it again.`,
    }
  }
  const list = (parsed as { advisories?: unknown } | null)?.advisories
  // `Object` gives null no fields, so an entry that is not an object fails the field list below.
  const getFields = (entry: unknown) =>
    Object.keys(Object(entry) as object)
      .filter((key) => key !== "reviewed")
      .sort()
      .join(",")
  const valid =
    Array.isArray(list) &&
    list.every(
      (entry: unknown) =>
        getFields(entry) === "detected,package,range,severity" &&
        ["package", "severity", "range", "detected"].every(
          (field) => typeof (entry as Record<string, unknown>)[field] === "string",
        ) &&
        getIsRealDay((entry as DetectedAdvisory).detected),
    )
  if (!valid) {
    return {
      ok: false,
      error: `${DEV_ADVISORIES_PATH} must be { "advisories": [{ "package", "severity", "range", "detected": "YYYY-MM-DD" }] }. Delete it; the next run writes it again, with today as the day each advisory was seen.`,
    }
  }
  const advisories = list as DetectedAdvisory[]
  const badReview = advisories.find(
    (advisory) => "reviewed" in advisory && !getIsReview(advisory.reviewed),
  )
  if (badReview) {
    return {
      ok: false,
      error: `${DEV_ADVISORIES_PATH}: ${badReview.package}'s "reviewed" must be { "via": [ids], "nodes": [paths], "reason", "recheck" }, each list non-empty and each text non-empty. Fix it by hand; deleting the file loses the review.`,
    }
  }
  const future = advisories.find((advisory) => advisory.detected > today)
  if (future) {
    return {
      ok: false,
      error: `${DEV_ADVISORIES_PATH} says ${future.package} was first seen on ${future.detected}, after today (${today}). Set it to the day the advisory was first seen, or delete the file; the next run writes it again with today.`,
    }
  }
  return { ok: true, advisories }
}

/**
 * Dates each finding from the day its package was first seen with an advisory, kept or today, and judges it
 * against its frame. The day is kept per package: a wider range or a changed severity for the same package
 * keeps the first day, so the frame never restarts while the package stays vulnerable.
 * @param findings - this run's development-only advisories, none critical.
 * @param kept - the first-seen file's advisories.
 * @param today - YYYY-MM-DD.
 * @returns every finding with its first-seen and due days, and whether it is past its frame.
 * @internal Exported for direct unit coverage.
 */
export function judgeDevAdvisories(
  findings: readonly { readonly name: string; readonly severity: string; readonly range: string }[],
  kept: readonly DetectedAdvisory[],
  today: string,
): readonly (DetectedAdvisory & { readonly due: string; readonly overdue: boolean })[] {
  return findings.map((finding) => {
    const advisory = { package: finding.name, severity: finding.severity, range: finding.range }
    const earlier = kept.filter((entry) => entry.package === finding.name)
    const [detected = today] = earlier.map((entry) => entry.detected).sort()
    const days =
      REMEDIATION_DAYS[finding.severity as keyof typeof REMEDIATION_DAYS] ??
      REMEDIATION_DAYS.unknown
    const due = computeRemediationDue(detected, days)
    const reviewed = earlier.find((entry) => entry.reviewed !== undefined)?.reviewed
    return {
      ...advisory,
      detected,
      ...(reviewed === undefined ? {} : { reviewed }),
      due,
      overdue: today > due,
    }
  })
}

/**
 * @param options.now - the clock; defaults to now.
 * @returns the `SecurityDevDeps` check.
 */
export function createSecurityDevDepsCheck(
  options: { readonly getNow?: () => Date } = {},
): CheckDefinitionConfig {
  return {
    run: ["node", SCRIPT_PATH],
    output: { format: "json" },
    policy: async ({ result }): Promise<PolicyResult> => {
      const envelope = parseToolEnvelope<ToolResult>(result, "npm audit", "Dev dependency audit:")
      if (!envelope.ok) return envelope.result
      const report = envelope.value
      if (!report.ok) {
        return {
          outcome: "fail",
          rationale: `Dev dependency audit: ${report.error} Run \`npm audit\` by hand and fix what it prints.`,
        }
      }

      const findings = listDevOnlyFindings(report.all, report.production)
      const blocking = findings.filter((finding) => BLOCKING.has(finding.severity))
      if (blocking.length > 0) {
        return {
          outcome: "fail",
          rationale: [
            `Dev dependency audit: ${String(blocking.length)} critical advisory(ies) in development tooling that runs in CI; update the dependency or pin a fixed version with an \`overrides\` entry:`,
            ...blocking.map(
              (finding) =>
                `- ${finding.name} [${finding.severity}]${formatCweSuffix([CWE_VULNERABLE_COMPONENT])} ${finding.range}`,
            ),
            ...(findings.length > blocking.length
              ? [`Plus ${String(findings.length - blocking.length)} lower-severity advisory(ies).`]
              : []),
          ].join("\n"),
        }
      }

      const file = path.join(process.cwd(), DEV_ADVISORIES_PATH)
      const today = (options.getNow?.() ?? new Date()).toISOString().slice(0, 10)
      const kept = readDetected(existsSync(file) ? readFileSync(file).toString() : undefined, today)
      if (!kept.ok)
        return {
          outcome: "fail",
          rationale: `Dev dependency audit: ${kept.error} Run the check again after that.`,
        }
      const judged = judgeDevAdvisories(findings, kept.advisories, today)

      // The file holds exactly this run's findings: a new one is added with today, a resolved one is dropped. JSON
      // leaves out a `reviewed` that is undefined.
      const next = judged.map(({ package: name, severity, range, detected, reviewed }) => ({
        package: name,
        severity,
        range,
        detected,
        reviewed,
      }))
      const changed = JSON.stringify(next) !== JSON.stringify(kept.advisories)
      if (changed) {
        if (next.length === 0) rmSync(file)
        else {
          mkdirSync(path.dirname(file), { recursive: true })
          writeFileAtomic(file, `${JSON.stringify({ advisories: next }, null, 2)}\n`)
        }
      }
      const commit = changed
        ? ` ${DEV_ADVISORIES_PATH} was updated; commit it, so the days hold in CI.`
        : ""

      if (judged.length === 0) {
        return {
          outcome: "pass",
          rationale: `Dev dependency audit: no advisory is reachable only through development dependencies.${commit}`,
        }
      }
      const getLine = (a: (typeof judged)[number]) =>
        `- ${a.package} [${a.severity}]${formatCweSuffix([CWE_VULNERABLE_COMPONENT])} ${a.range}: first seen ${a.detected}, due by ${a.due}${a.reviewed === undefined ? "" : `; reviewed: ${a.reviewed.reason}`}`
      // A review covers the advisories and copies it names, and only those.
      const list = (items: readonly string[]) => items.join(", ")
      const moved = judged.flatMap((advisory) => {
        if (advisory.reviewed === undefined) return []
        const reported = findAuditCauses(report.all, advisory.package)
        const getSame = (a: readonly string[], b: readonly string[]) =>
          list(a) === list([...b].sort())
        return getSame(reported.via, advisory.reviewed.via) &&
          getSame(reported.nodes, advisory.reviewed.nodes)
          ? []
          : [
              `- ${advisory.package}: advisories ${list(reported.via)} (reviewed ${list([...advisory.reviewed.via].sort())}); copies ${list(reported.nodes)} (reviewed ${list([...advisory.reviewed.nodes].sort())})`,
            ]
      })
      if (moved.length > 0) {
        return {
          outcome: "fail",
          rationale: [
            `Dev dependency audit: ${String(moved.length)} reviewed advisory(ies) in ${DEV_ADVISORIES_PATH} differ from what npm audit reports; read the new advisories or copies, then update \`reviewed\` or remove it:`,
            ...moved,
            ...(commit === "" ? [] : [commit.trim()]),
          ].join("\n"),
        }
      }
      const overdue = judged.filter((advisory) => advisory.overdue)
      if (overdue.length > 0) {
        return {
          outcome: "fail",
          rationale: [
            `Dev dependency audit: ${String(overdue.length)} development-only advisory(ies) past the remediation time frame in SECURITY.md; update the dependency or pin a fixed version with an \`overrides\` entry:`,
            ...overdue.map(getLine),
            ...(commit === "" ? [] : [commit.trim()]),
          ].join("\n"),
        }
      }
      return {
        outcome: "pass",
        rationale: [
          `Dev dependency audit: ${String(judged.length)} development-only advisory(ies), each inside its remediation time frame in SECURITY.md:${commit}`,
          ...judged.map(getLine),
        ].join("\n"),
      }
    },
  }
}
