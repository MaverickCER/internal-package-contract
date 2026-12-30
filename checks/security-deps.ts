// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * `SecurityDeps`: no known vulnerability ships in what users install, unless a committed record
 * accepts it.
 *
 * Reads: `npm audit --omit=dev --json` over the lockfile and the registry, and
 * `.repo-contract/exceptions/security-deps.json`. The audit's raw output stays in the evidence; an
 * accepted finding is never stripped from it.
 *
 * Fails on a `critical` advisory, which no record can accept. Fails on any lower advisory whose
 * record is missing or incomplete. Fails on a record past its remediation time frame: a record
 * names the day its advisory was `published`, and accepts the finding only until that day plus the
 * frame of its severity ({@link REMEDIATION_DAYS}: `high` 14 days, `moderate` 30, `low` and `info`
 * 90, `unknown` 14; `createSecurityDepsCheck({ remediationDays })` sets others, as the repo's SECURITY.md
 * documents them). So a component `npm audit` reports in what users install stays only within its
 * documented time frame.
 * Fails on a record whose advisory is gone (stale; delete it).
 * Fails when npm could not check anything, such as when the registry cannot be reached or there is no lockfile. Fails
 * when the audit output is not JSON, and when the exception registry cannot be loaded or written. Never warns.
 *
 * Exceptions: id `security-deps:<package>@<range>` with `package`, `range`, `severity` and
 * `published` (the advisory's publication day, `YYYY-MM-DD`, `""` in a blank stub) fields,
 * the security fields and the version 2 fields. The security fields are `alternatives`,
 * `remediation`, `method` and `exceptionType`, of any type. A blank stub is written for every new
 * finding; the check fails until it is filled in.
 *
 * Runs in the consumer `contract` job, in both git hooks, and in IPC's own self-contract.
 *
 * Limits: one finding per vulnerable package, as npm groups them, so one entry can cover several
 * advisories. npm's `--omit=dev` does not always separate a hoisted package from the dev-only paths
 * that reach it. A tooling-only package can therefore surface here. `SecurityDevDeps` audits the
 * rest of the tree. A registry that answers every audit with no advisories, as some private mirrors do, looks the
 * same as one with nothing to report.
 *
 * Example record:
 *
 * ```json
 * {
 *   "exceptions": [
 *     {
 *       "id": "security-deps:tar@<6.2.1",
 *       "version": 2,
 *       "justification": "Reached only through the publisher's own tooling; no patched release yet.",
 *       "alternatives": "Replace the dependency that pulls it in.",
 *       "remediation": "Upgrade as soon as a patched release exists.",
 *       "method": "independent-human-review",
 *       "exceptionType": "scheduled-remediation",
 *       "package": "tar",
 *       "range": "<6.2.1",
 *       "severity": "high",
 *       "published": "2026-12-20",
 *       "ruleBroken": "No known vulnerability ships in what users install.",
 *       "attempted": "An `overrides` entry; the dependency's own version range rejects it.",
 *       "constraint": "The patched release is not published yet.",
 *       "whyPreferable": "A tracked, dated exception beats removing the feature that needs the dependency.",
 *       "residualRisk": "The advisory's path traversal, in a dependency users install.",
 *       "revisitWhen": "A patched release is published.",
 *       "expires": "2026-12-31"
 *     }
 *   ]
 * }
 * ```
 */
import path from "node:path"
import type { CheckDefinitionConfig, PolicyResult } from "repo-contract"
import type {
  ExceptionClassification,
  ExceptionPolicy,
  ExceptionPolicyConfig,
  ExceptionRecordCore,
  StandardSchemaV1,
} from "repo-contract/helpers"
import { validateExceptionPolicyConfig } from "repo-contract/helpers"
import {
  EXCEPTION_TYPES,
  EXCEPTION_V2_FIELD_KEYS,
  SECURITY_EXCEPTION_FIELD_KEYS,
  createEmptyV2Fields,
  evaluateFindingVerdict,
  getIsValidNonEmptyStringField,
  loadAndReconcileExceptionRegistry,
  validateExceptionRegistry,
  validateSecurityExceptionFields,
} from "./exception-record.js"
import type {
  ExceptionV2Fields,
  ExceptionRegistrySchema,
  ExceptionMethod,
  ExceptionType,
} from "./exception-record.js"
import { REMEDIATION_DAYS, getIsRealDay, computeRemediationDue } from "./remediation.js"
import type { Severity } from "./remediation.js"
import { CWE_VULNERABLE_COMPONENT, formatCweSuffix } from "./cwe.js"
import { describeAbnormalTermination } from "./shared.js"
import { RUNTIME_AUDIT, getAuditProblem } from "../scripts/npm-audit.mjs"

export { REMEDIATION_DAYS, getIsRealDay, computeRemediationDue }

const REGISTRY_RELATIVE_PATH = ".repo-contract/exceptions/security-deps.json"

const SEVERITY_VALUES = new Set(["info", "low", "moderate", "high", "critical"])
/** The options of {@link createSecurityDepsCheck}. */
export interface SecurityDepsOptions {
  /**
   * Remediation days by severity, over {@link REMEDIATION_DAYS}: whole numbers of days from 0 to 365.
   * @defaultValue {@link REMEDIATION_DAYS}: `high` 14, `moderate` 30, `low` 90, `info` 90, `unknown` 14
   */
  readonly remediationDays?: Partial<Record<Exclude<Severity, "critical">, number>>
  /** The clock, for tests. @defaultValue the system clock */
  readonly getNow?: () => Date
}

/** Why a record with a blank publication day cannot be timed. */
const PUBLISHED_MISSING: readonly string[] = ["published"]

interface NpmAuditVulnerability {
  readonly severity?: string
  readonly range?: string
}
interface NpmAuditReport {
  readonly vulnerabilities?: Record<string, NpmAuditVulnerability>
}

/**
 * One normalized `npm audit` finding: one per vulnerable top-level package name, as npm audit
 * groups them. A single entry can cover several advisories.
 */
interface NormalizedDepFinding {
  readonly id: string
  readonly package: string
  readonly range: string
  readonly severity: Severity
}

/** One `.repo-contract/exceptions/security-deps.json` record: the shared security-family fields plus this registry's own identity fields. */
interface SecurityDepsExceptionRecord extends Partial<ExceptionV2Fields> {
  readonly id: string
  readonly version: 1 | 2
  readonly justification: string
  readonly alternatives: string
  readonly remediation: string
  readonly method: "" | ExceptionMethod
  readonly exceptionType: "" | ExceptionType
  readonly package: string
  readonly range: string
  readonly severity: Severity
  /** The advisory's publication day, `YYYY-MM-DD`; `""` in a blank stub. */
  readonly published: string
}

/**
 * `security-deps:<package>@<range>`: stable while the same vulnerable range is reported. A version
 * bump or a different advisory changes `range` and the id with it. So a stale record is never
 * reused for an unrelated finding.
 * @internal Exported for direct unit coverage: see this module's own doc comment.
 */
export function deriveSecurityDepsExceptionId(finding: {
  readonly package: string
  readonly range: string
}): string {
  return `security-deps:${finding.package}@${finding.range}`
}

/**
 * A fresh, blank exception record for a finding with no matching record yet.
 * @internal Exported for direct unit coverage: see this module's own doc comment.
 */
export function createSecurityDepsStub(
  finding: NormalizedDepFinding,
  id: string,
): SecurityDepsExceptionRecord {
  return {
    id,
    version: 2,
    justification: "",
    alternatives: "",
    remediation: "",
    method: "",
    exceptionType: "",
    ...createEmptyV2Fields(),
    package: finding.package,
    range: finding.range,
    severity: finding.severity,
    published: "",
  }
}

/** @internal Exported for direct unit coverage: see this module's own doc comment. */
export const SECURITY_DEPS_EXCEPTION_SCHEMA: ExceptionRegistrySchema<SecurityDepsExceptionRecord> =
  {
    namespace: "security-deps:",
    metadataKeys: [...SECURITY_EXCEPTION_FIELD_KEYS, "package", "range", "severity", "published"],
    validateRecord(core: ExceptionRecordCore, raw, index, errors) {
      const at = `exceptions[${String(index)}]`
      const security = validateSecurityExceptionFields(raw, index, EXCEPTION_TYPES, errors)

      const { package: pkg, range, severity } = raw
      const pkgValid = getIsValidNonEmptyStringField(pkg, `${at}.package`, errors)
      const rangeValid = getIsValidNonEmptyStringField(range, `${at}.range`, errors)
      // Stryker disable ConditionalExpression: replacing `typeof severity === "string"` with `true`
      // is behaviorally equivalent here. `SEVERITY_VALUES` is a `Set<string>`, and
      // `severity === "unknown"` is a strict string comparison. So both disjuncts are `false` for
      // any non-string `severity`, with no coercion and no throw. The guard serves TypeScript's
      // narrowing only. Hand-verified 2026-09-17: this mutation leaves all 438 tests passing.
      const severityValid =
        typeof severity === "string" && (SEVERITY_VALUES.has(severity) || severity === "unknown")
      // Stryker restore ConditionalExpression
      if (!severityValid) {
        errors.push(
          `${at}.severity must be one of "info", "low", "moderate", "high", "critical", "unknown" (got ${JSON.stringify(severity)}). Set it to one of those.`,
        )
      }

      const { published } = raw
      // A blank stub has "" until the advisory's day is filled in; the policy, not the validator, refuses a blank one.
      const publishedValid = published === "" || getIsRealDay(published)
      if (!publishedValid) {
        errors.push(
          `${at}.published must be the advisory's publication day as YYYY-MM-DD, or "" in a blank stub (got ${JSON.stringify(published)}). Set it to that day.`,
        )
      }

      if (security === undefined || !pkgValid || !rangeValid || !severityValid || !publishedValid)
        return undefined

      const identity = { package: pkg, range }
      const derived = deriveSecurityDepsExceptionId(identity)
      if (derived !== core.id) {
        errors.push(
          `${at}.id ${JSON.stringify(core.id)} does not match the id derived from its own package/range (${JSON.stringify(derived)}). Set the id to the derived one.`,
        )
        return undefined
      }

      return {
        id: core.id,
        version: 1,
        justification: core.justification,
        ...security,
        ...identity,
        severity: severity as Severity,
        published: published as string,
      }
    },
  }

/**
 * A critical runtime advisory is never waivable: a vulnerability that bad in what users install is
 * fixed or removed, not excused. Every lower severity (a `high` advisory with no patched release yet is
 * common in a required chain) needs a complete, finding-specific exception.
 */
const REQUIREMENTS = [
  "justification",
  "alternatives",
  "remediation",
  "method",
  "exceptionType",
  ...EXCEPTION_V2_FIELD_KEYS,
]
const SECURITY_DEPS_POLICY: ExceptionPolicyConfig = {
  "security-deps": {
    default: { mode: "exception", requirements: [...REQUIREMENTS] },
    rules: { critical: { mode: "forbidden" } },
  },
}
const SECURITY_DEPS_GLOBAL_DEFAULT_POLICY: ExceptionPolicy = {
  mode: "exception",
  requirements: [...REQUIREMENTS],
}
const VALID_SECURITY_DEPS_REQUIREMENTS = [
  "justification",
  "alternatives",
  "remediation",
  "method",
  "exceptionType",
  ...EXCEPTION_V2_FIELD_KEYS,
] as const

/**
 * The time-frame verdict of a finding its record otherwise permits: `insufficient` while the record
 * names no publication day, `future` when that day is after today (it would stretch the frame),
 * `overdue` once today is past the day plus the severity's frame, else `permitted`.
 * @internal Exported for direct unit coverage: see this module's own doc comment.
 */
export function evaluateTimeFrame(
  finding: NormalizedDepFinding,
  record: SecurityDepsExceptionRecord,
  days: Readonly<Record<Exclude<Severity, "critical">, number>>,
  today: string,
): {
  readonly verdict: "insufficient" | "future" | "overdue" | "permitted"
  readonly due?: string
} {
  if (record.published === "") return { verdict: "insufficient" }
  if (record.published > today) return { verdict: "future" }
  // A critical finding is forbidden before this runs; any other severity has a frame.
  const frame = days[finding.severity as Exclude<Severity, "critical">]
  const due = computeRemediationDue(record.published, frame)
  return today > due ? { verdict: "overdue", due } : { verdict: "permitted", due }
}

/** The frames to use, or what is wrong with the given ones. */
function getFramesOf(
  given: SecurityDepsOptions["remediationDays"],
): Readonly<Record<Exclude<Severity, "critical">, number>> | string {
  const frames = { ...REMEDIATION_DAYS, ...given }
  for (const [severity, days] of Object.entries(frames))
    if (!Number.isInteger(days) || days < 0 || days > 365)
      // The function's own name, so a rename fails the typecheck here (TS2304). Stable because this package ships
      // unminified, which the NoMinify check enforces.
      return `${createSecurityDepsCheck.name}({ remediationDays }) needs a whole number of days from 0 to 365 for "${severity}" (got ${JSON.stringify(days)}).`
  return frames
}

/** @internal Exported for direct unit coverage: see this module's own doc comment. */
export function evaluateFinding(
  finding: NormalizedDepFinding,
  record: SecurityDepsExceptionRecord | undefined,
): {
  readonly verdict: "forbidden" | "insufficient" | "permitted" | "unmatched"
  readonly missing: readonly string[]
} {
  // Stryker disable ObjectLiteral, StringLiteral -- unlike SecuritySocket (which forbids
  // critical/high outright), SECURITY_DEPS_POLICY has one group ("security-deps"). Its `default`
  // policy is value-identical to SECURITY_DEPS_GLOBAL_DEFAULT_POLICY (see both above). Every
  // severity requires the same full field set, with no per-category rule to select. When the
  // classification picks no specific rule, `resolveExceptionPolicy` falls back to the group
  // default, or to the global default when no group matches. So corrupting or dropping this
  // classification still resolves to the same policy. Hand-verified 2026-09-17: applying this
  // mutation by hand leaves the whole suite passing.
  const classifications: readonly [ExceptionClassification, ...ExceptionClassification[]] = [
    { group: "security-deps", category: finding.severity },
  ]
  // Stryker restore ObjectLiteral, StringLiteral
  return evaluateFindingVerdict(
    record,
    classifications,
    SECURITY_DEPS_POLICY,
    SECURITY_DEPS_GLOBAL_DEFAULT_POLICY,
  )
}

const REGISTRY_SCHEMA: StandardSchemaV1<unknown, readonly SecurityDepsExceptionRecord[]> = {
  "~standard": {
    version: 1,
    vendor: "internal-package-contract",
    validate: (value: unknown) => {
      const result = validateExceptionRegistry(value, SECURITY_DEPS_EXCEPTION_SCHEMA)
      return result.ok
        ? { value: result.records }
        : { issues: result.errors.map((message) => ({ message })) }
    },
  },
}

/**
 * Normalizes `npm audit --json`'s own `vulnerabilities` object into one finding per package.
 * @internal Exported for direct unit coverage: see this module's own doc comment.
 */
export function normalizeFindings(report: NpmAuditReport): readonly NormalizedDepFinding[] {
  return Object.entries(report.vulnerabilities ?? {}).map(([name, vulnerability]) => {
    const severityRaw = vulnerability.severity
    // Stryker disable ConditionalExpression: replacing `typeof severityRaw === "string"` with
    // `true` is behaviorally equivalent here. `SEVERITY_VALUES` is a `Set<string>`, so
    // `SEVERITY_VALUES.has(severityRaw)` is `false` for any non-string, with no coercion and no
    // throw. The guard serves TypeScript's narrowing for the `severityRaw as Severity` cast below.
    // Hand-verified 2026-09-17: this mutation leaves all 438 tests passing.
    const severity: Severity =
      typeof severityRaw === "string" && SEVERITY_VALUES.has(severityRaw)
        ? (severityRaw as Severity)
        : "unknown"
    // Stryker restore ConditionalExpression
    const range =
      typeof vulnerability.range === "string" && vulnerability.range.length > 0
        ? vulnerability.range
        : "unknown"
    return {
      id: deriveSecurityDepsExceptionId({ package: name, range }),
      package: name,
      range,
      severity,
    }
  })
}

/**
 * @param options - The remediation time frames by severity and the clock.
 * @returns the `SecurityDeps` check.
 */
export function createSecurityDepsCheck(options: SecurityDepsOptions = {}): CheckDefinitionConfig {
  const frames = getFramesOf(options.remediationDays)
  const now = options.getNow ?? (() => new Date())
  return {
    run: ["npm", ...RUNTIME_AUDIT],
    output: { format: "json" },
    policy: async ({ result }): Promise<PolicyResult> => {
      const terminated = describeAbnormalTermination(result, "npm audit")
      if (terminated) return { outcome: "fail", rationale: terminated }

      // `npm audit` exits non-zero the moment it finds anything; `output.success` reflects only
      // whether stdout parsed as JSON, independent of that exit code.
      if (!result.output?.success) {
        return {
          outcome: "fail",
          rationale:
            "npm audit output could not be parsed as JSON. Run `npm audit --omit=dev --json` to see what it printed; an npm older than 7 or a registry that does not support audits is the usual cause.",
        }
      }
      const report: unknown = result.output.value
      const problem = getAuditProblem(report, RUNTIME_AUDIT)
      if (problem !== undefined) return { outcome: "fail", rationale: problem }

      if (typeof frames === "string") return { outcome: "fail", rationale: frames }
      const findings = normalizeFindings(report as NpmAuditReport)

      const registryPath = path.join(process.cwd(), REGISTRY_RELATIVE_PATH)
      const persisted = await loadAndReconcileExceptionRegistry(
        registryPath,
        REGISTRY_RELATIVE_PATH,
        REGISTRY_SCHEMA,
        findings,
        createSecurityDepsStub,
      )
      if (!persisted.ok) return { outcome: "fail", rationale: persisted.rationale }
      const { activeRecords, staleRecords, newStubIds } = persisted.registry

      const configErrors = validateExceptionPolicyConfig(
        SECURITY_DEPS_POLICY,
        VALID_SECURITY_DEPS_REQUIREMENTS,
      )
      // Stryker disable all -- SECURITY_DEPS_POLICY/VALID_SECURITY_DEPS_REQUIREMENTS are fixed,
      // valid module constants (defined above). They never vary at runtime, so this guard never
      // sees a misconfigured policy, and no test can reach it without breaking them. It stays as
      // defense in depth against a future editing mistake in SECURITY_DEPS_POLICY.
      if (configErrors.length > 0) {
        return {
          outcome: "fail",
          rationale: [
            "SECURITY_DEPS_POLICY is misconfigured. Fix each entry:",
            ...configErrors.map((e) => `- ${e}`),
          ].join("\n"),
        }
      }
      // Stryker restore all

      const activeById = new Map(activeRecords.map((r) => [r.id, r]))
      const staleLines = staleRecords.map(
        (record) =>
          `- Stale exception in ${REGISTRY_RELATIVE_PATH}: ${JSON.stringify(record.id)}; npm audit no longer reports this vulnerability; delete this entry.`,
      )
      const today = now().toISOString().slice(0, 10)
      const determinants = findings.map((finding) => {
        const record = activeById.get(finding.id)
        const judged = evaluateFinding(finding, record)
        if (judged.verdict !== "permitted") return { finding, ...judged, due: undefined }
        // A permitted verdict always has its record.
        const timed = evaluateTimeFrame(
          finding,
          record as SecurityDepsExceptionRecord,
          frames,
          today,
        )
        // Stryker disable next-line ArrayDeclaration,ConditionalExpression: equivalent: `missing` is read only for an insufficient verdict
        const missing = timed.verdict === "insufficient" ? PUBLISHED_MISSING : []
        return { finding, verdict: timed.verdict, missing, due: timed.due }
      })
      const offenders = determinants.filter((d) => d.verdict !== "permitted")

      if (offenders.length === 0 && staleLines.length === 0) {
        // Stryker disable all -- unlike SecuritySocket, every severity here requires the full
        // field set (see this module's doc comment). So `createSecurityDepsStub`'s blank stub is
        // never "permitted". Every finding behind a new stub (`newStubIds`) is its own offender.
        // That makes `offenders.length` nonzero, which skips this branch. So `newStubIds.length >
        // 0` is never true here. Hand-verified 2026-09-17: this mutation leaves the whole suite
        // passing. It stays as defense in depth.
        const suffix =
          newStubIds.length > 0
            ? ` (${String(newStubIds.length)} new record(s) scaffolded blank in ${REGISTRY_RELATIVE_PATH})`
            : ""
        // Stryker restore all
        return {
          outcome: "pass",
          rationale: `${String(findings.length)} npm audit finding(s) evaluated: all permitted by a complete exception record.${suffix}`,
        }
      }

      const offenderLines = offenders.map((d) => {
        // Stryker disable all -- `activeById` is built from `activeRecords`, which
        // `reconcileAndPersistExceptionRegistry` fills with an entry for every id in `findings`
        // (existing or a new stub). So `activeById.get(finding.id)` is never `undefined` here, and
        // `evaluateFinding` never returns "unmatched" on this path. Hand-verified 2026-09-17: this
        // mutation leaves the whole suite passing. It stays as defense in depth against a
        // reconcile/evaluate bijection bug.
        const detail =
          d.verdict === "unmatched"
            ? "no reconciled exception record (registry integrity failure)"
            : d.verdict === "future"
              ? `published ${String((activeById.get(d.finding.id) as SecurityDepsExceptionRecord).published)}, which is after today (${today}); write the day the advisory was published, as its GitHub advisory page gives it`
              : d.verdict === "overdue"
                ? `past its remediation time frame: a ${d.finding.severity} advisory published ${String((activeById.get(d.finding.id) as SecurityDepsExceptionRecord).published)} was due by ${String(d.due)}; update, replace or remove ${d.finding.package}`
                : d.verdict === "forbidden"
                  ? "a critical advisory, which no record can accept; update, replace or remove the package"
                  : `exception incomplete (missing: ${d.missing.join(", ")}); fill these in its record in ${REGISTRY_RELATIVE_PATH}${d.missing.includes("published") ? ", with published as the day the advisory was published (YYYY-MM-DD, from its advisory page)" : ""}`
        // Stryker restore all
        return `- ${d.finding.id} [${d.finding.severity}]${formatCweSuffix([CWE_VULNERABLE_COMPONENT])}: ${detail}`
      })

      return {
        outcome: "fail",
        rationale: [
          `${String(offenders.length + staleRecords.length)} npm audit finding(s) or stale record(s) need attention. Fix or record each one:`,
          ...offenderLines,
          ...staleLines,
        ].join("\n"),
      }
    },
  }
}
