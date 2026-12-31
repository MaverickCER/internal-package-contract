// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * The record shape of `.repo-contract/exceptions/coderabbit.json`, how a record's id is derived, and the blank
 * stub review.ts writes for a finding with no record yet.
 *
 * A record is invalid, and the `CodeRabbit` check fails, in three cases. Its id does not match its
 * `file`/`severity`/`summary`. Its `severity` is not one the stream can report. Its `method` is
 * `mechanical-reverification`: no tool can re-run an AI finding to confirm it. `exceptionType` may
 * be any shared type except `validated-false-positive`, for the same reason.
 */
import { createHash } from "node:crypto"
import {
  EXCEPTION_TYPES,
  SECURITY_EXCEPTION_FIELD_KEYS,
  createEmptyV2Fields,
  getIsValidNonEmptyStringField,
  validateSecurityExceptionFields,
} from "../../checks/exception-record.js"
import type { ExceptionRegistrySchema, ExceptionType } from "../../checks/exception-record.js"
import { getIsLegacyIdOf } from "../../checks/exception-record.js"
import type { CoderabbitExceptionRecord, NormalizedFinding } from "./evidence-types.js"

/** Every value a stored record's `severity` may hold: `"unknown"` included, since a record mirrors whatever `normalizeFinding` assigned. */
const SEVERITY_VALUES = new Set<unknown>(["critical", "major", "minor", "unknown"])

/**
 * `"validated-false-positive"` is excluded from a CodeRabbit exception's allowed set. A
 * deterministic scanner can be re-run to confirm a finding does not apply; an AI finding has no
 * such tool. A CodeRabbit finding judged incorrect is dismissed through another type, such as
 * `"accepted-risk"` or `"tooling-limitation"`, backed by `method: "independent-human-review"`.
 */
export const CODERABBIT_EXCEPTION_TYPES: readonly ExceptionType[] = EXCEPTION_TYPES.filter(
  (type) => type !== "validated-false-positive",
)

/**
 * The check-namespaced semantic identity of one CodeRabbit finding:
 * `coderabbit:<file>:<severity>:<sha256 of the trimmed summary, all 64 hex characters>`. Injective over a run
 * (two findings with identical file+severity+summary are true duplicates); churns across a
 * re-review whose summary prose changed.
 * @param finding - The finding's (or record's) identity fields.
 * @param finding.file - The finding's file path, verbatim from CodeRabbit.
 * @param finding.severity - The normalized severity tier.
 * @param finding.summary - The finding's descriptive text (hashed into the id).
 * @returns The semantic id.
 */
export function deriveCoderabbitExceptionId(finding: {
  readonly file: string
  readonly severity: string
  readonly summary: string
}): string {
  const hash = createHash("sha256").update(finding.summary.trim()).digest("hex")
  return `coderabbit:${finding.file}:${finding.severity}:${hash}`
}

/**
 * A fresh, blank exception record for a finding with no matching record yet: every authoring field
 * starts empty (valid registry data, only policy-insufficient).
 * @param finding - The unmatched finding.
 * @param id - The canonical id reconciliation computed (equals `finding.id`).
 * @returns The blank stub record.
 */
export function createCoderabbitStub(
  finding: NormalizedFinding,
  id: string,
): CoderabbitExceptionRecord {
  return {
    id,
    version: 2,
    justification: "",
    alternatives: "",
    remediation: "",
    method: "",
    exceptionType: "",
    ...createEmptyV2Fields(),
    file: finding.file,
    severity: finding.severity,
    summary: finding.summary,
  }
}

/** The per-registry schema for `.repo-contract/exceptions/coderabbit.json`. */
export const CODERABBIT_EXCEPTION_SCHEMA: ExceptionRegistrySchema<CoderabbitExceptionRecord> = {
  namespace: "coderabbit:",
  metadataKeys: [...SECURITY_EXCEPTION_FIELD_KEYS, "file", "severity", "summary"],
  validateRecord(core, raw, index, errors) {
    const at = `exceptions[${String(index)}]`
    const { file, severity, summary } = raw

    const fileValid = getIsValidNonEmptyStringField(file, `${at}.file`, errors)
    const severityValid = SEVERITY_VALUES.has(severity)
    if (!severityValid) {
      errors.push(
        `${at}.severity must be one of ${[...SEVERITY_VALUES].map((s) => JSON.stringify(s)).join(", ")} (got ${JSON.stringify(severity)}). Set it to one of those.`,
      )
    }
    const summaryValid = getIsValidNonEmptyStringField(summary, `${at}.summary`, errors)

    const security = validateSecurityExceptionFields(raw, index, CODERABBIT_EXCEPTION_TYPES, errors)
    if (security?.method === "mechanical-reverification") {
      errors.push(
        `${at}.method must be "independent-human-review" for a CodeRabbit waiver: there is no tool this check can mechanically re-run to substantiate dismissing an AI-generated finding (repo-contract ADR 0014). Set method to "independent-human-review".`,
      )
      return undefined
    }

    // Stryker disable next-line ConditionalExpression: when `security` is undefined its validator has already pushed an error, so the registry is invalid either way -- the check only narrows the type
    if (!fileValid || !severityValid || !summaryValid || security === undefined) return undefined

    const identity = { file, severity: severity as string, summary }
    const derived = deriveCoderabbitExceptionId(identity)
    // A legacy 12-hex id of this same record is accepted and carried forward as the full id, so the next write
    // stores it (accept-and-rewrite).
    if (derived !== core.id && !getIsLegacyIdOf(core.id, derived)) {
      errors.push(
        `${at}.id ${JSON.stringify(core.id)} does not match the id derived from its own file/severity/summary (${JSON.stringify(derived)}). Set the id to that value.`,
      )
      return undefined
    }

    return {
      id: derived,
      version: 1,
      justification: core.justification,
      ...security,
      file,
      severity: severity as CoderabbitExceptionRecord["severity"],
      summary,
    }
  },
}
