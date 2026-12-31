// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * `Naming`: a function's name says what it does, constants stand out, and no function takes a long list of
 * positional parameters.
 *
 * Reads: every TypeScript and JavaScript file git tracks or would track, tests, examples, scripts, the template and
 * hand-written declaration files included; fixtures, `node_modules/`, `dist/`, `coverage/`, `reports/`, generated
 * docs, built Storybook (`storybook-static/`, `docs/storybook/`) and the API baselines under `.repo-contract/api-contract/` are left out. `scripts/naming/scan.mjs` parses each file with the package's own TypeScript, so a name in a string or a
 * comment is never read. Also reads package.json `"internal-package-contract"."naming"` and
 * `.repo-contract/exceptions/naming.json`.
 *
 * A function is a function declaration, a function or arrow held by a variable, a class method, a class property
 * that holds a function (written, callable by type, or declared with a function type), and a method signature or
 * function-typed property signature on an interface or type literal. A class member that a type the class
 * implements or extends declares follows that declaration: judged there in the package, passed when a dependency or
 * TypeScript's library declares it, judged by its own name when the type does not resolve. An object literal's
 * callable member follows the type its place declares (a generic parameter through its constraint) the same way, and
 * is judged by its own name when no type declares it. Each string key a package's mapped type turns into a function
 * member is judged at the union that declares it. Data keys, getters, setters and constructors are not name-checked.
 *
 * Fails on:
 * - a function whose first word (the leading lowercase run, after any `#`, `_` or `$`) is not a verb in
 *   `scripts/naming/verbs.txt` or the package's own `verbs`. `is` and `has` are not verbs (`getIsOpen`); an event is
 *   `subscribeX`, returning the function that ends the subscription; a handler a class defines is `handleX`.
 * - a PascalCase function outside a `.tsx` or `.jsx` file, unless its declared type is a React component type
 *   (`ComponentType`, `FC`, `FunctionComponent`, `ExoticComponent`, or a function returning `ReactNode` or
 *   `JSX.Element`).
 * - a module-level `const` that is not SCREAMING_SNAKE_CASE and holds no function, component or class. In a
 *   `*.stories.*` file, Storybook's `Meta`, `StoryObj`, `Story` and `StoryFn` exports keep their names.
 * - a function with more than {@link MAX_PARAMETERS} parameters, named or anonymous: pass one options object.
 * - a `verbs` entry that is not a WordNet 3.1 verb (`scripts/naming/wordnet-verbs.txt`), a `platformNames` or
 *   `platformMembers` entry with no https `source`, a `platformMembers` entry no member matches, a scan that read 0
 *   files, a registry that does not load, and a stale or incomplete record.
 * Never warns.
 *
 * Built in, never recorded: names a platform calls (Workers `fetch`, `scheduled`, `queue`, `alarm`, the Durable
 * Object WebSocket callbacks, custom-element callbacks, `toJSON`, `then`, `toString`, `valueOf`, React class
 * lifecycle methods, Vitest `setup`/`teardown`, the node:fs names IPC's managed `build-fs` adapter mirrors), and `on`
 * plus an uppercase letter on a property or method signature (an event prop). docs/naming.md gives each its source.
 *
 * Exceptions: a name another party fixes and no rule above covers. An adapter that mirrors a platform API lists the
 * names in `platformNames`, each with its doc link. A member an outside shape fixes on one interface, type alias or
 * class is a `platformMembers` entry `{ owner, member, source, file? }`, covering its name and parameters there only. Anything else takes a record, id `naming:<kind>:<file>:<name>`,
 * with `kind`, `file` and `name` fields and the version 2 fields, `revisitWhen` required. The failing rationale prints
 * the exact id.
 *
 * Runs in the consumer `contract` job, in both git hooks, and in IPC's own self-contract.
 */
import path from "node:path"
import type { CheckDefinitionConfig, PolicyResult } from "repo-contract"
import type { ExceptionRecordCore, StandardSchemaV1 } from "repo-contract/helpers"
import { loadExceptionRegistry } from "repo-contract/helpers"
import type { NamingFinding } from "../scripts/naming/scan.mjs"
import { MAX_PARAMETERS } from "../scripts/naming/scan.mjs"
import { listIncompleteFields } from "./environment-exceptions.js"
import { getIsValidNonEmptyStringField, validateExceptionRegistry } from "./exception-record.js"
import type { ExceptionRegistrySchema, ExceptionV2Fields } from "./exception-record.js"
import { PACKAGE_ROOT, parseToolEnvelope } from "./shared.js"

export { MAX_PARAMETERS }

const REGISTRY_RELATIVE_PATH = ".repo-contract/exceptions/naming.json"
const SCRIPT_PATH = path.join(PACKAGE_ROOT, "scripts", "check-naming.mjs")
const KINDS = new Set(["verb", "pascal", "const", "params"])

/** One `.repo-contract/exceptions/naming.json` record. */
export interface NamingExceptionRecord extends Partial<ExceptionV2Fields> {
  readonly id: string
  readonly version: 1 | 2
  readonly justification: string
  readonly kind: NamingFinding["kind"]
  readonly file: string
  readonly name: string
}

/**
 * @param parts - the identity fields.
 * @returns `naming:<kind>:<file>:<name>`, the id a record for this finding carries.
 */
export function deriveNamingId(parts: {
  readonly kind: string
  readonly file: string
  readonly name: string
}): string {
  return `naming:${parts.kind}:${parts.file}:${parts.name}`
}

/** @internal Exported for direct unit coverage. */
export const NAMING_EXCEPTION_SCHEMA: ExceptionRegistrySchema<NamingExceptionRecord> = {
  namespace: "naming:",
  metadataKeys: ["kind", "file", "name"],
  validateRecord(core: ExceptionRecordCore, raw, index, errors) {
    const at = `exceptions[${String(index)}]`
    const { kind, file, name } = raw
    const kindValid = getIsValidNonEmptyStringField(kind, `${at}.kind`, errors)
    const fileValid = getIsValidNonEmptyStringField(file, `${at}.file`, errors)
    const nameValid = getIsValidNonEmptyStringField(name, `${at}.name`, errors)
    if (!kindValid || !fileValid || !nameValid) return undefined
    if (!KINDS.has(kind)) {
      errors.push(
        `${at}.kind ${JSON.stringify(kind)} is not one of verb, pascal, const, params. Set the finding's kind.`,
      )
      return undefined
    }
    const derived = deriveNamingId({ kind, file, name })
    if (derived !== core.id) {
      errors.push(
        `${at}.id ${JSON.stringify(core.id)} does not match the id derived from its own kind/file/name (${JSON.stringify(derived)}). Set the id to the derived one.`,
      )
      return undefined
    }
    return {
      id: core.id,
      version: 1,
      justification: core.justification,
      kind: kind as NamingFinding["kind"],
      file,
      name,
    }
  },
}

const REGISTRY_SCHEMA: StandardSchemaV1<unknown, readonly NamingExceptionRecord[]> = {
  "~standard": {
    version: 1,
    vendor: "internal-package-contract",
    validate: (value: unknown) => {
      const result = validateExceptionRegistry(value, NAMING_EXCEPTION_SCHEMA)
      return result.ok
        ? { value: result.records }
        : { issues: result.errors.map((message) => ({ message })) }
    },
  },
}

type ToolResult =
  | { readonly ok: true; readonly files: number; readonly findings: readonly NamingFinding[] }
  | { readonly ok: false; readonly error: string }

/**
 * @param findings - every finding.
 * @returns the count per rule, as `verb 12, const 3`.
 * @internal Exported for direct unit coverage.
 */
export function summarizeByKind(findings: readonly NamingFinding[]): string {
  const counts = new Map<string, number>()
  for (const finding of findings) counts.set(finding.kind, (counts.get(finding.kind) ?? 0) + 1)
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([kind, count]) => `${kind} ${String(count)}`)
    .join(", ")
}

/** @returns the `Naming` check. */
export function createNamingCheck(): CheckDefinitionConfig {
  return {
    run: ["node", SCRIPT_PATH],
    output: { format: "json" },
    policy: async ({ result }): Promise<PolicyResult> => {
      const envelope = parseToolEnvelope<ToolResult>(result, "node", "Naming:")
      if (!envelope.ok) return envelope.result
      const report = envelope.value
      if (!report.ok)
        return {
          outcome: "fail",
          rationale: `Naming: could not scan the repository: ${report.error} Fix that, then run the check again.`,
        }
      if (report.files === 0) {
        return {
          outcome: "fail",
          rationale:
            "Naming: read 0 files, so no name was checked. It reads the TypeScript and JavaScript files git tracks or would track; check that .gitignore does not hide the package's files, then run the check again.",
        }
      }
      const loaded = await loadExceptionRegistry({
        path: path.join(process.cwd(), REGISTRY_RELATIVE_PATH),
        schema: REGISTRY_SCHEMA,
      })
      if (!loaded.ok) {
        return {
          outcome: "fail",
          rationale: [
            `Naming: ${REGISTRY_RELATIVE_PATH} failed to load. Fix each error:`,
            ...loaded.errors.map((error) => `- ${error}`),
          ].join("\n"),
        }
      }
      const now = new Date()
      const records = new Map(loaded.records.map((record) => [record.id, record]))
      const covered = new Set<string>()
      const offenders: { finding: NamingFinding; problem: string }[] = []
      for (const finding of report.findings) {
        const record = records.get(finding.id)
        if (record === undefined) {
          offenders.push({ finding, problem: finding.message })
          continue
        }
        covered.add(record.id)
        const missing = listIncompleteFields(record, now)
        if (missing.length > 0)
          offenders.push({
            finding,
            problem: `${finding.message} Its record is incomplete (missing: ${missing.join(", ")}).`,
          })
      }
      const stale = loaded.records.filter((record) => !covered.has(record.id))
      if (offenders.length === 0 && stale.length === 0) {
        const recorded =
          covered.size === 0
            ? ""
            : `; ${String(covered.size)} recorded in ${REGISTRY_RELATIVE_PATH}`
        return {
          outcome: "pass",
          rationale: `Naming: every name in ${String(report.files)} file(s) follows the rules${recorded}.`,
        }
      }
      const lines = [
        ...offenders.map(
          ({ finding, problem }) =>
            `- ${finding.file}:${String(finding.line)} ${problem} (id ${finding.id})`,
        ),
        ...stale.map(
          (record) =>
            `- Stale record in ${REGISTRY_RELATIVE_PATH}: ${JSON.stringify(record.id)}; that name is gone or now follows the rules; delete this entry.`,
        ),
      ]
      const summary =
        offenders.length === 0 ? "" : ` (${summarizeByKind(offenders.map((o) => o.finding))})`
      return {
        outcome: "fail",
        rationale: [
          `Naming: ${String(offenders.length + stale.length)} problem(s)${summary}. Rename each one as its line says, or, for a name another party fixes, record it in ${REGISTRY_RELATIVE_PATH}:`,
          ...lines,
        ].join("\n"),
      }
    },
  }
}
