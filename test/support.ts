/**
 * Shared test fixtures for `checks/*.test.ts`: every check's `policy` is a
 * pure function of a `PolicyContext`-shaped object, so a check is testable in
 * complete isolation by constructing one directly, with no real subprocess
 * ever spawned. `makeResult`/`makeContext` build the minimal, well-formed
 * shape `repo-contract`'s own `CheckEvidence`/`PolicyContext` require;
 * override only the fields a given test cares about.
 */
import { mkdtempSync, realpathSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import type { CheckEvidence, Evidence, PolicyContext } from "repo-contract"
import type { ScopeDocument } from "../scripts/affected-scope.mjs"

/** Throws unless a folder is a scratch folder a test may run writing git commands in: see test/git-write-guard.ts. */
export { assertScratchDir } from "./git-write-guard.ts"

let emptyHooksPath: string | undefined
/**
 * An empty folder to set as a fixture repository's `core.hooksPath` right after `git init`, so no hook from the global
 * or system git config runs inside a test. A repository's own setting wins over those. Made once per test file.
 */
export function getEmptyHooksPath(): string {
  emptyHooksPath ??= mkdtempSync(path.join(realpathSync(tmpdir()), "ipc-no-hooks-"))
  return emptyHooksPath
}

/** A `CheckEvidence` for a process that completed with `exitCode` (default 0) and the given output. */
export function makeResult(overrides: Partial<CheckEvidence> = {}): CheckEvidence {
  return {
    command: "true",
    args: [],
    startedAt: "2026-01-01T00:00:00.000Z",
    completedAt: "2026-01-01T00:00:01.000Z",
    durationMs: 1000,
    exitCode: 0,
    signal: null,
    stdout: "",
    stderr: "",
    status: "completed",
    ...overrides,
  }
}

/** A `CheckEvidence` reporting a successfully-parsed JSON `output.value`. */
export function makeJsonResult(
  value: unknown,
  overrides: Partial<CheckEvidence> = {},
): CheckEvidence {
  return makeResult({
    output: { format: "json", success: true, value },
    ...overrides,
  })
}

/** A `CheckEvidence` reporting a JSON parse failure. */
export function makeJsonParseFailure(
  error: string,
  overrides: Partial<CheckEvidence> = {},
): CheckEvidence {
  return makeResult({
    output: { format: "json", success: false, error },
    ...overrides,
  })
}

/** A minimal, well-formed `Evidence`: `siblingChecks` populates `evidence.checks` for a policy that reads a sibling's own result (e.g. `Coverage` reading `evidence.checks["Tests"]`). */
export function makeEvidence(
  siblingChecks: Readonly<Record<string, CheckEvidence>> = {},
): Evidence {
  return {
    version: 1,
    startedAt: "2026-01-01T00:00:00.000Z",
    completedAt: "2026-01-01T00:00:01.000Z",
    durationMs: 1000,
    checks: siblingChecks,
  }
}

/** A minimal `PolicyContext` wrapping `result`, with empty sibling evidence/dependencies unless overridden. */
export function makeContext(
  result: CheckEvidence,
  overrides: Partial<Omit<PolicyContext, "result">> = {},
): PolicyContext {
  return {
    result,
    evidence: makeEvidence(),
    dependencies: {},
    ...overrides,
  }
}

/**
 * A `PolicyContext` carrying the scope document as the run hands it (`wrapWithScope` in scripts/affected-scope.mjs).
 * repo-contract's `PolicyContext` has no `scope`; IPC's run adds it, and `checks/scope.ts` reads it.
 */
export function makeScopedContext(
  result: CheckEvidence,
  scope: ScopeDocument,
): PolicyContext & { readonly scope: ScopeDocument } {
  return { ...makeContext(result), scope }
}

/** Every `version: 2` exception-record field blank: what a freshly scaffolded stub carries. */
export const BLANK_V2 = {
  ruleBroken: "",
  attempted: "",
  constraint: "",
  whyPreferable: "",
  residualRisk: "",
  revisitWhen: "",
  expires: "",
} as const

/** Every `version: 2` exception-record field written: what a complete, reviewed record carries. */
export const COMPLETE_V2 = {
  ruleBroken: "The rule this exception breaks.",
  attempted: "What was tried first and why it did not work.",
  constraint: "The technical constraint that forced the exception.",
  whyPreferable: "Why the chosen outcome beats the alternatives.",
  residualRisk: "The risk that remains.",
  revisitWhen: "The condition under which this record is reopened.",
  expires: "",
} as const

/** The rationale a check gives for a degradation no exception record covers (see `checks/environment-exceptions.ts`). */
export function getUnexcepted(id: string, rationale: string): string {
  return `Not evaluated (no exception recorded; add or complete in .repo-contract/exceptions/environment.json: ${id} (no record)): ${rationale}`
}
