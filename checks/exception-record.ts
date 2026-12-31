// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * The record validator every `.repo-contract/exceptions/*.json` registry shares. Also the
 * security-family fields and verdict helpers the registry-backed checks build on. repo-contract
 * leaves this layer unpublished, so it lives here once instead of in every check.
 *
 * Every record carries `id`, `version` and `justification`. A `version: 2` record also carries
 * `ruleBroken`, `attempted`, `constraint`, `whyPreferable`, `residualRisk`, `revisitWhen` and
 * `expires`. `expires` is `YYYY-MM-DD`, or `""` for none; the key must be present. A `version: 1`
 * record is still read so a registry can migrate one record at a time.
 *
 * A registry fails to load when a record has an unknown key, an id outside the registry's
 * namespace, or a duplicate id. The same for a wrong version or an invalid field. Its check then
 * fails, listing every problem. A blank field does not fail loading: completeness is each check's
 * policy. A scaffolded stub therefore loads and then fails as incomplete.
 *
 * The security-family registries add `alternatives`, `remediation`, `method` and `exceptionType`.
 * Those are `socket.json`, `security-deps.json`, `dist-urls.json`, `code-scanning.json` and
 * `coderabbit.json`. `validated-false-positive` needs `method: "mechanical-reverification"`.
 * `SecuritySocket` accepts only {@link SOCKET_EXCEPTION_TYPES}; `CodeScanning` only
 * `dev-only-not-shipped`.
 *
 * `loadAndReconcileExceptionRegistry` is the one place a check writes to the consumer's tree. It
 * writes a blank stub for each new finding. It keeps a record whose finding is gone, marked stale
 * for the policy.
 */
import { mkdir } from "node:fs/promises"
import path from "node:path"
import {
  loadExceptionRegistry,
  reconcileExceptions,
  writeExceptionRegistry,
  evaluateExceptionRecord,
} from "repo-contract/helpers"
import type {
  ExceptionClassification,
  ExceptionPolicy,
  ExceptionPolicyConfig,
  ExceptionRecordCore,
  StandardSchemaV1,
} from "repo-contract/helpers"

/**
 * A per-registry validator plugged into {@link validateExceptionRegistry}: it owns everything
 * about one registry's own record shape beyond the three-field core every
 * `.repo-contract/exceptions/*.json` record shares.
 */
export interface ExceptionRegistrySchema<TRecord extends { readonly id: string }> {
  /** The mandatory `id` prefix for this registry, e.g. `"mutation:"`. A record whose id does not start with it is a namespace (integrity) failure, never a "stale" record. */
  readonly namespace: string
  /** Every own key a record of this registry may carry *beyond* the core `id`/`version`/`justification`. Any other own key fails validation. */
  readonly metadataKeys: readonly string[]
  /**
   * Validates `raw`'s registry-specific fields on top of the already-validated `core`, and
   * rebuilds the full typed record from scratch (never spreads `raw`). Pushes one message per
   * problem onto `errors` and returns `undefined` when any field is invalid.
   * @param core - The already-validated `id`/`version`/`justification`.
   * @param raw - The untrusted parsed object (all keys already confirmed to be in `metadataKeys` plus the core three).
   * @param index - The record's index in the registry array, for error messages.
   * @param errors - Accumulates every validation problem found across the whole registry.
   * @returns The freshly-rebuilt typed record, or `undefined` if any field was invalid.
   */
  readonly validateRecord: (
    core: ExceptionRecordCore,
    raw: Readonly<Record<string, unknown>>,
    index: number,
    errors: string[],
  ) => TRecord | undefined
}

/**
 * The fields a `version: 2` exception record carries on top of `id`/`version`/`justification`
 * (and any registry-specific ones). Together they are what makes an exception auditable. They say
 * which rule is being broken, what was tried first, and the technical constraint that forced the
 * exception. They also say why the chosen outcome is preferable to the alternatives, what risk
 * remains, and the condition under which the record must be reopened. `expires` is a required key
 * holding a hard date (`YYYY-MM-DD`, or `""` for none) after which the record no longer counts.
 */
export const EXCEPTION_V2_FIELD_KEYS = [
  "ruleBroken",
  "attempted",
  "constraint",
  "whyPreferable",
  "residualRisk",
  "revisitWhen",
] as const

/**
 * Every key a v2 record may carry beyond its registry's own: the {@link EXCEPTION_V2_FIELD_KEYS}
 * plus `expires`. `expires` is a date, or `""` for none, and the key must be present.
 */
const EXCEPTION_V2_ALL_KEYS = [...EXCEPTION_V2_FIELD_KEYS, "expires"] as const

/** The version-2 fields of an exception record; every one is an empty string on a freshly scaffolded stub until a human writes it. */
export interface ExceptionV2Fields {
  readonly ruleBroken: string
  readonly attempted: string
  readonly constraint: string
  readonly whyPreferable: string
  readonly residualRisk: string
  readonly revisitWhen: string
  readonly expires: string
}

/** Every v2 field blank: what a newly scaffolded stub starts with. */
export function createEmptyV2Fields(): ExceptionV2Fields {
  return {
    ruleBroken: "",
    attempted: "",
    constraint: "",
    whyPreferable: "",
    residualRisk: "",
    revisitWhen: "",
    expires: "",
  }
}

/**
 * A record that carries the optional version-2 structure. `version: 1` records (the legacy shape)
 * have none of the {@link ExceptionV2Fields}. Both versions are accepted, so a registry can migrate
 * record by record. The inventory reports how many legacy records remain.
 */
export interface VersionedExceptionRecord {
  readonly id: string
  readonly version: 1 | 2
}

/** Whether `record` is a legacy `version: 1` record. */
export function getIsLegacyRecord(record: { readonly version: 1 | 2 }): boolean {
  return record.version === 1
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

/**
 * Whether an `expires` value (`YYYY-MM-DD`) is in the past relative to `now`.
 * @param expires - The record's `expires` string (`""` means it never expires).
 * @param now - The clock to compare against.
 * @returns `true` only for a valid date strictly before today's date.
 */
export function getIsExpired(expires: string, now: Date = new Date()): boolean {
  // An empty string is not a date either, so it is never expired.
  if (!ISO_DATE.test(expires)) return false
  return expires < now.toISOString().slice(0, 10)
}

function validateV2Fields(
  entry: Readonly<Record<string, unknown>>,
  index: number,
  errors: string[],
): ExceptionV2Fields | undefined {
  const at = `exceptions[${String(index)}]`
  let ok = true
  for (const key of EXCEPTION_V2_FIELD_KEYS) {
    if (typeof entry[key] !== "string") {
      errors.push(
        `${at}.${key} must be a string (a version 2 record carries it). Set it to a string.`,
      )
      ok = false
    }
  }
  const expires = entry["expires"]
  if (typeof expires !== "string" || (expires !== "" && !ISO_DATE.test(expires))) {
    errors.push(
      `${at}.expires must be "" or a YYYY-MM-DD date (got ${JSON.stringify(expires)}). Set it to one of those.`,
    )
    ok = false
  }
  if (!ok) return undefined
  return Object.fromEntries(
    EXCEPTION_V2_ALL_KEYS.map((key) => [key, entry[key] as string]),
  ) as unknown as ExceptionV2Fields
}

function getIsPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function validateOneExceptionRecord<TRecord extends { readonly id: string }>(
  entry: unknown,
  index: number,
  schema: ExceptionRegistrySchema<TRecord>,
  errors: string[],
): TRecord | undefined {
  if (!getIsPlainObject(entry)) {
    errors.push(`exceptions[${String(index)}] must be an object. Replace it with an object.`)
    return undefined
  }

  const allowedKeys = new Set<string>(["id", "version", "justification", ...schema.metadataKeys])
  if (entry["version"] === 2) for (const key of EXCEPTION_V2_ALL_KEYS) allowedKeys.add(key)
  const unknownKeys = Object.keys(entry).filter((key) => !allowedKeys.has(key))
  if (unknownKeys.length > 0) {
    errors.push(
      `exceptions[${String(index)}] has unrecognized field(s) ${unknownKeys.map((key) => JSON.stringify(key)).join(", ")}; only ${[...allowedKeys].map((key) => JSON.stringify(key)).join(", ")} are permitted. Remove the other fields.`,
    )
  }

  const { id, version, justification } = entry

  const idValid =
    typeof id === "string" && id.startsWith(schema.namespace) && id.length > schema.namespace.length
  if (!idValid) {
    errors.push(
      `exceptions[${String(index)}].id must be a non-empty string beginning with ${JSON.stringify(schema.namespace)} (got ${JSON.stringify(id)}). Set it to one that does.`,
    )
  }

  const versionValid = version === 1 || version === 2
  if (!versionValid) {
    errors.push(
      `exceptions[${String(index)}].version must be the number 2 (or the legacy 1) (got ${JSON.stringify(version)}). Set it to 2.`,
    )
  }

  const justificationValid = typeof justification === "string"
  if (!justificationValid) {
    errors.push(`exceptions[${String(index)}].justification must be a string. Write one.`)
  }

  if (!idValid || !versionValid || !justificationValid || unknownKeys.length > 0) {
    return undefined
  }

  const v2 = version === 2 ? validateV2Fields(entry, index, errors) : undefined
  if (version === 2 && v2 === undefined) return undefined

  const record = schema.validateRecord({ id, version: 1, justification }, entry, index, errors)
  if (record === undefined || v2 === undefined) return record
  // The registry's own validator rebuilds the record at version 1; a v2 record keeps its version
  // and carries its structured fields alongside the registry-specific ones.
  return { ...record, version: 2, ...v2 } as unknown as TRecord
}

/**
 * Validates an untrusted parsed value as one exception registry's `exceptions` array against
 * `schema`. Every problem found is reported: `ok: false` with the full list, not only the first.
 * A single bad record fails the whole registry rather than being dropped.
 * @param value - The parsed (otherwise untrusted) value: expected to be an array of record objects.
 * @param schema - The per-registry schema (namespace, permitted metadata keys, field validator).
 * @returns Every valid, freshly-rebuilt record, or every validation error found.
 */
export function validateExceptionRegistry<TRecord extends { readonly id: string }>(
  value: unknown,
  schema: ExceptionRegistrySchema<TRecord>,
):
  | { readonly ok: true; readonly records: readonly TRecord[] }
  | { readonly ok: false; readonly errors: readonly string[] } {
  if (!Array.isArray(value)) {
    return {
      ok: false,
      errors: ['An exception registry\'s "exceptions" must be a JSON array of records.'],
    }
  }

  const errors: string[] = []
  const records: TRecord[] = []
  const seenIds = new Map<string, number>()

  for (const [index, entry] of value.entries()) {
    const record = validateOneExceptionRecord(entry, index, schema, errors)
    if (record === undefined) continue

    const firstIndex = seenIds.get(record.id)
    if (firstIndex !== undefined) {
      errors.push(
        `exceptions[${String(index)}] reuses the id ${JSON.stringify(record.id)} already held by exceptions[${String(firstIndex)}]. Give it its own id.`,
      )
      continue
    }
    seenIds.set(record.id, index)
    records.push(record)
  }

  if (errors.length > 0) return { ok: false, errors }
  return { ok: true, records }
}

/**
 * The closed vocabulary of *why* a security-family exception (`SecuritySocket`, `SecurityDeps`,
 * ...) is tolerated. It is ported from repo-contract's `scripts/shared/exception-record.ts`, which
 * is unpublished there too (this module's header says why). Each retrofitted check may narrow
 * which members apply to it.
 *
 * - `"validated-false-positive"`: the finding does not actually apply here. Only satisfiable
 *   alongside `method: "mechanical-reverification"`: re-running the same tool that raised the
 *   finding, scoped narrowly, and confirming it no longer fires. Never satisfiable by opinion
 *   alone.
 * - `"accepted-risk"`: the finding is real, and is knowingly tolerated.
 * - `"compensating-control"`: a different, already-in-place mitigation covers the same risk.
 * - `"tooling-limitation"`: the finding is an artifact of the scanning tool itself, not of this
 *   codebase's own behavior.
 * - `"scheduled-remediation"`: the fix is planned and tracked, not yet landed.
 * - `"platform-or-vendor-constraint"`: the finding cannot be resolved without a change outside
 *   this repository's own control (an upstream dependency, a platform API).
 * - `"required-for-package-to-exist"`: the package cannot exist at all without the flagged
 *   dependency or behavior; removing it would remove the package's purpose. The only type
 *   `SecuritySocket` accepts.
 * - `"dev-only-not-shipped"`: the finding is in development-only code (tests, scripts, docs, CI
 *   configuration) that never reaches a build, a runtime or a published package. The only type
 *   `CodeScanning` accepts.
 */
export const EXCEPTION_TYPES = [
  "validated-false-positive",
  "accepted-risk",
  "compensating-control",
  "tooling-limitation",
  "scheduled-remediation",
  "platform-or-vendor-constraint",
  "required-for-package-to-exist",
  "dev-only-not-shipped",
] as const

export type ExceptionType = (typeof EXCEPTION_TYPES)[number]

/**
 * The exception types `SecuritySocket` accepts. Critical and high alerts are never waivable at
 * all (policy, not type). For everything else the type must say what is true. The four choices:
 * - `validated-false-positive`: a heuristic that does not apply, re-verified mechanically.
 * - `tooling-limitation`: an artifact of the scanner.
 * - `accepted-risk`: a real but tolerated property.
 * - `required-for-package-to-exist`: the dependency is why the package exists.
 */
export const SOCKET_EXCEPTION_TYPES: readonly ExceptionType[] = [
  "validated-false-positive",
  "tooling-limitation",
  "accepted-risk",
  "required-for-package-to-exist",
]

/** The only exception type `CodeScanning` accepts: the finding is in code that is never shipped. */
export const CODE_SCANNING_EXCEPTION_TYPES: readonly ExceptionType[] = ["dev-only-not-shipped"]

/**
 * How an exception's claim was substantiated: a required root field on every security-family
 * exception record.
 *
 * - `"mechanical-reverification"`: real, tool-backed evidence; the same tool that raised the
 *   finding, re-run narrowly, confirms it no longer applies. The only method that can back
 *   `exceptionType: "validated-false-positive"`.
 * - `"independent-human-review"`: a human's own accountable judgment call; covers everything
 *   mechanical re-verification cannot reach (an accepted-risk decision on a real, unfixable
 *   finding).
 * - `"policy-rule"`: no individual judged this record; a standing rule of this standard decided
 *   it (for example `CodeScanning` rejecting every alert in development-only code by location).
 *   The record says so rather than asserting a review that never happened.
 */
const EXCEPTION_METHODS = [
  "mechanical-reverification",
  "independent-human-review",
  "policy-rule",
] as const

export type ExceptionMethod = (typeof EXCEPTION_METHODS)[number]

/** The four root fields every security-family exception record carries on top of the shared core (`id`/`version`/`justification`). */
export interface SecurityExceptionFields {
  readonly alternatives: string
  readonly remediation: string
  readonly method: "" | ExceptionMethod
  readonly exceptionType: "" | ExceptionType
}

/** The four {@link SecurityExceptionFields} key names, in canonical order: every security-registry schema lists these among its `metadataKeys`. */
export const SECURITY_EXCEPTION_FIELD_KEYS = [
  "alternatives",
  "remediation",
  "method",
  "exceptionType",
] as const

/**
 * Validates the four {@link SecurityExceptionFields} on a candidate record: each a string, and
 * `method` and `exceptionType` each either `""` or a recognized member. It also applies the
 * cross-field refinement: a `"validated-false-positive"` claim, once its `method` is filled in at
 * all, must be `"mechanical-reverification"`. An all-empty stub passes: completeness is the policy's
 * concern, not the validator's.
 * @param raw - The untrusted parsed record object.
 * @param index - The record's index in the registry array, for error messages.
 * @param allowedExceptionTypes - This registry's permitted `exceptionType` values.
 * @param errors - Accumulates every validation problem found.
 * @returns The four validated fields, or `undefined` if any was invalid.
 */
export function validateSecurityExceptionFields(
  raw: Readonly<Record<string, unknown>>,
  index: number,
  allowedExceptionTypes: readonly ExceptionType[],
  errors: string[],
): SecurityExceptionFields | undefined {
  const at = `exceptions[${String(index)}]`
  const { alternatives, remediation, method, exceptionType } = raw

  const alternativesValid = typeof alternatives === "string"
  if (!alternativesValid) errors.push(`${at}.alternatives must be a string. Write one.`)
  const remediationValid = typeof remediation === "string"
  if (!remediationValid) errors.push(`${at}.remediation must be a string. Write one.`)

  // Stryker disable ConditionalExpression: `typeof method === "string"` guarding
  // `.includes(method)` is an equivalent mutant when forced to `true`. `Array.includes` on a
  // string array uses SameValueZero (no coercion), so a non-string `method` never matches.
  // Hand-verified: forcing this to `true` leaves every test in exception-record.test.ts passing.
  const methodValid =
    method === "" ||
    (typeof method === "string" && (EXCEPTION_METHODS as readonly string[]).includes(method))
  // Stryker restore ConditionalExpression
  if (!methodValid) {
    errors.push(
      `${at}.method must be "" or one of ${EXCEPTION_METHODS.map((m) => JSON.stringify(m)).join(", ")} (got ${JSON.stringify(method)}). Set it to one of those.`,
    )
  }

  // Stryker disable ConditionalExpression: `typeof exceptionType === "string"` guarding
  // `.includes(exceptionType)` is an equivalent mutant when forced to `true`, as the `method`
  // guard above is. `Array.includes` never matches a non-string against a string array.
  // Hand-verified: forcing this to `true` leaves every test in exception-record.test.ts passing.
  const exceptionTypeValid =
    exceptionType === "" ||
    (typeof exceptionType === "string" &&
      (allowedExceptionTypes as readonly string[]).includes(exceptionType))
  // Stryker restore ConditionalExpression
  if (!exceptionTypeValid) {
    errors.push(
      `${at}.exceptionType must be "" or one of ${allowedExceptionTypes.map((t) => JSON.stringify(t)).join(", ")} (got ${JSON.stringify(exceptionType)}). Set it to one of those.`,
    )
  }

  if (!alternativesValid || !remediationValid || !methodValid || !exceptionTypeValid) {
    return undefined
  }

  if (
    exceptionType === "validated-false-positive" &&
    method !== "" &&
    method !== "mechanical-reverification"
  ) {
    errors.push(
      `${at}: exceptionType "validated-false-positive" requires method "mechanical-reverification" (a false-positive claim rests on a re-run, not opinion); got method ${JSON.stringify(method)}. Set the method to "mechanical-reverification".`,
    )
    return undefined
  }

  return {
    alternatives,
    remediation,
    method: method as SecurityExceptionFields["method"],
    exceptionType: exceptionType as SecurityExceptionFields["exceptionType"],
  }
}

/** `value` is a non-empty string: pushes a `"<at> must be a non-empty string."` message onto `errors` otherwise. Shared identity-field validator every registry schema with a required string key (`package`, `type`, `range`, ...) uses. */
export function getIsValidNonEmptyStringField(
  value: unknown,
  at: string,
  errors: string[],
): value is string {
  const valid = typeof value === "string" && value.length > 0
  if (!valid) errors.push(`${at} must be a non-empty string. Write one.`)
  return valid
}

/**
 * Reads one of `record`'s own string fields: the `fieldValue` accessor both `evaluateExceptionRecord`
 * and {@link evaluateFindingVerdict} take. Every exception record here is a flat, string-keyed shape,
 * so this one generic accessor covers all of them. A legacy `version: 1` record has none of the
 * structured {@link EXCEPTION_V2_FIELD_KEYS}. For those it answers {@link LEGACY_FIELD_VALUE}, so
 * the record stays valid until it is migrated. A `version: 2` record must have written them.
 */
export function getRecordFieldValue<TRecord>(record: TRecord, requirement: string): string {
  const flat = record as unknown as Record<string, unknown>
  const value = flat[requirement]
  if (typeof value === "string") return value
  const isV2Field = (EXCEPTION_V2_FIELD_KEYS as readonly string[]).includes(requirement)
  return isV2Field && flat["version"] === 1 ? LEGACY_FIELD_VALUE : ""
}

/** What a legacy record reports for a structured field it never had (non-empty, so a v1 record still satisfies a v2 requirement). */
export const LEGACY_FIELD_VALUE = "(legacy version 1 record)"

/** How many hex characters of the digest an id kept before ids carried all 64. */
export const LEGACY_HASH_LENGTH = 12

/**
 * Whether `id` is a record id from before ids carried the full digest: the id `derived` gives, with its last part cut
 * to the first `LEGACY_HASH_LENGTH` hex characters. Such an id is accepted and rewritten to `derived` the next time
 * the registry is written ("accept-and-rewrite"). A 12-hex id that is not that prefix matches nothing. A 12-hex
 * prefix is 48 bits: a different suppression whose digest starts with the same 12 characters would take the record
 * over. Finding one takes about 2^48 hashes against a record that has not been rewritten yet, and each record is
 * rewritten on the first run that sees it.
 * @param id - the id a record carries.
 * @param derived - the full id computed from the record's own fields.
 * @returns true for the legacy form of `derived`.
 */
export function getIsLegacyIdOf(id: string, derived: string): boolean {
  const cut = derived.lastIndexOf(":") + 1
  const hash = id.slice(cut)
  return (
    id.length === cut + LEGACY_HASH_LENGTH &&
    id.slice(0, cut) === derived.slice(0, cut) &&
    /^[0-9a-f]+$/u.test(hash) &&
    derived.slice(cut).startsWith(hash)
  )
}

/** Widens typed records to the flat shape `writeExceptionRegistry` (`repo-contract/helpers`) accepts: TypeScript will not infer the implicit index signature through an `interface`. */
function getAsFlatExceptionRecords<TRecord extends { readonly id: string }>(
  records: readonly TRecord[],
): readonly (Record<string, unknown> & { readonly id: string })[] {
  return records as unknown as readonly (Record<string, unknown> & { readonly id: string })[]
}

/**
 * Evaluates one finding against its reconciled record. `undefined` means the reconcile <->
 * evaluate bijection broke. Every security-family check needs the `record === undefined ->
 * "unmatched"` short-circuit before it calls `evaluateExceptionRecord`. Sharing it here leaves each
 * check only its classification to supply.
 * @param record - This finding's reconciled active record, or `undefined` for a bijection failure.
 * @param classifications - This finding's own `{ group, category }` classification(s).
 * @param config - The check's own `ExceptionPolicyConfig`.
 * @param globalDefault - The check's own fallback policy for an unmatched classification.
 */
export function evaluateFindingVerdict<TRecord>(
  record: TRecord | undefined,
  classifications: readonly [ExceptionClassification, ...ExceptionClassification[]],
  config: ExceptionPolicyConfig,
  globalDefault: ExceptionPolicy,
): {
  readonly verdict: "forbidden" | "insufficient" | "permitted" | "unmatched"
  readonly missing: readonly string[]
} {
  if (record === undefined) return { verdict: "unmatched", missing: [] }
  const determinant = evaluateExceptionRecord({
    record,
    classifications,
    config,
    globalDefault,
    fieldValue: getRecordFieldValue,
  })
  return { verdict: determinant.verdict, missing: determinant.missing }
}

/** The registry state a batch of findings reconciled against, once persisted back to disk. */
export interface PersistedExceptionRegistry<TRecord> {
  readonly activeRecords: readonly TRecord[]
  readonly staleRecords: readonly TRecord[]
  readonly newStubIds: readonly string[]
}

/**
 * Reconciles `findings` against `existing` records and writes the result back to `registryPath`:
 * the one place any security-family check ever mutates the consumer's own tree. Shared by
 * `SecuritySocket` and `SecurityDeps`; every check supplies only its own finding/record types and
 * `createStub`.
 * @param registryRelativePath - The registry's own repo-relative path, for error messages only.
 */
export async function reconcileAndPersistExceptionRegistry<
  TFinding extends { readonly id: string },
  TRecord extends { readonly id: string },
>(
  registryPath: string,
  registryRelativePath: string,
  existing: readonly TRecord[],
  findings: readonly TFinding[],
  createStub: (finding: TFinding, id: string) => TRecord,
): Promise<
  | { readonly ok: true; readonly registry: PersistedExceptionRegistry<TRecord> }
  | { readonly ok: false; readonly rationale: string }
> {
  const reconciled = reconcileExceptions<TFinding, TRecord>({
    existing,
    findings,
    deriveId: (finding) => finding.id,
    createStub,
  })
  if (!reconciled.ok) {
    return {
      ok: false,
      rationale: `${registryRelativePath} could not be reconciled: ${reconciled.error}`,
    }
  }
  const { activeRecords, staleRecords, newStubIds } = reconciled.reconciliation

  try {
    await mkdir(path.dirname(registryPath), { recursive: true })
    const write = await writeExceptionRegistry({
      path: registryPath,
      records: getAsFlatExceptionRecords([...activeRecords, ...staleRecords]),
    })
    if (!write.ok) {
      return { ok: false, rationale: `Writing ${registryRelativePath} failed: ${write.error}` }
    }
  } catch (error) {
    return {
      ok: false,
      rationale: `Could not write ${registryRelativePath}: ${(error as Error).message}`,
    }
  }

  return { ok: true, registry: { activeRecords, staleRecords, newStubIds } }
}

/**
 * Loads a registry from disk, reconciles `findings` against it and persists the result. Every
 * registry-backed check performs this "read, reconcile, write back" sequence.
 * @param registryPath - Absolute path of the registry file.
 * @param registryRelativePath - The registry's repo-relative path, for rationales.
 * @param schema - Validates the file's records.
 * @param findings - This run's findings.
 * @param createStub - Builds a blank record for a finding with none yet.
 * @returns the reconciled registry, or the failure rationale to return verbatim.
 */
export async function loadAndReconcileExceptionRegistry<
  TFinding extends { readonly id: string },
  TRecord extends { readonly id: string },
>(
  registryPath: string,
  registryRelativePath: string,
  schema: StandardSchemaV1<unknown, readonly TRecord[]>,
  findings: readonly TFinding[],
  createStub: (finding: TFinding, id: string) => TRecord,
): Promise<
  | { readonly ok: true; readonly registry: PersistedExceptionRegistry<TRecord> }
  | { readonly ok: false; readonly rationale: string }
> {
  const loaded = await loadExceptionRegistry({ path: registryPath, schema })
  if (!loaded.ok) {
    return {
      ok: false,
      rationale: [
        `${registryRelativePath} failed to load and was left unchanged:`,
        ...loaded.errors.map((error) => `- ${error}`),
      ].join("\n"),
    }
  }
  return reconcileAndPersistExceptionRegistry(
    registryPath,
    registryRelativePath,
    loaded.records,
    findings,
    createStub,
  )
}
