// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/** The short codes of internal-package-contract's errors: the keys of `IPC_ERRORS.errors`. */
export type IpcErrorCode =
  | "COMMAND_UNKNOWN"
  | "ARGUMENT_INVALID"
  | "OPTION_INVALID"
  | "CONFIG_INVALID"
  | "FILE_NOT_FOUND"
  | "BASELINE_CORRUPT"
  | "BASELINE_UPDATE_REFUSED"
  | "WORKTREE_DIRTY"
  | "GIT_UNAVAILABLE"
  | "GIT_REF_NOT_FOUND"
  | "REPOSITORY_UNRESOLVED"
  | "RELEASE_NOT_FOUND"
  | "TOOL_NOT_INSTALLED"
  | "SERVICE_AUTH_REQUIRED"
  | "SERVICE_ACCESS_DENIED"
  | "GITHUB_API_FAILED"
  | "GITHUB_RESULT_TRUNCATED"
  | "NETWORK_UNREACHABLE"
  | "COMMAND_FAILED"
  | "COMMAND_NOT_COMPLETED"
  | "COMMAND_TIMED_OUT"
  | "TOOL_OUTPUT_INVALID"
  | "CHECK_COULD_NOT_RUN"
  | "CHECK_NOT_EVALUATED"
  | "EXCEPTION_REGISTRY_INVALID"
  | "FILE_WRITE_FAILED"
  | "GENERATED_STALE"
  | "COMPILER_UNAVAILABLE"
  | "BUNDLE_FAILED"
  | "API_EXTRACTOR_FAILED"
  | "SUITE_INVALID"
  | "MUTATION_REPORT_INVALID"
  | "UNEXPECTED_ERROR"

/** What the reader can do, as a kind of step (error-cap's `TroubleshootingAction`). */
export type IpcTroubleshootingAction =
  | "retry"
  | "retry-later"
  | "wait"
  | "fix-input"
  | "check-connection"
  | "sign-in"
  | "use-another-method"
  | "contact-support"

/** The error categories of error-cap's `ErrorCategory`, as far as IPC uses them. */
export type IpcErrorCategory =
  | "validation"
  | "authentication"
  | "authorization"
  | "network"
  | "timeout"
  | "configuration"
  | "conflict"
  | "not-found"
  | "resource-exhausted"
  | "unavailable"
  | "integrity"
  | "serialization"
  | "runtime"

/** One entry of {@link IPC_ERRORS}, shaped as an entry of `defineErrors` input. */
export interface IpcErrorEntry {
  /** What kind of failure this is. */
  readonly category: IpcErrorCategory
  /** The message for the person who ran the command. */
  readonly publicMessage: string
  /** What the reader can do, or `null` when there is nothing to do. */
  readonly troubleshooting: {
    readonly text: string
    readonly action: IpcTroubleshootingAction
  } | null
  /** The fix, and how to avoid the whole class of error. */
  readonly developerFix: string
  /** Whether and when a caller may retry. */
  readonly retry?: {
    readonly retryable: boolean | "unknown"
    readonly retryAfterMs?: number
    readonly reason?: string
  }
  /** The HTTP status the owner suggests. No IPC error sets one. */
  readonly httpStatus?: number
}

/**
 * Every error the code of internal-package-contract (IPC) produces, as `defineErrors` input.
 *
 * @remarks
 * The namespace is `INTERNAL_PACKAGE_CONTRACT`, so the code of `CONFIG_INVALID` is
 * `INTERNAL_PACKAGE_CONTRACT.CONFIG_INVALID`. Each key of `errors` is the short code. An entry has a
 * `category` from error-cap's list, a `publicMessage`, `troubleshooting` (or `null`), a `developerFix` that says
 * the fix and how to avoid the whole class of error, and `retry` where retrying can help. No entry sets
 * `httpStatus`: IPC is a command line tool and a library of checks, and answers no HTTP request.
 *
 * Code the consumer supplies (the contract file, custom checks, benchmark suites, budget modules) is not
 * covered here: its errors are error-cap's `CORE.CALLBACK_FAILED`. A finding a check reports about the
 * consumer's code is not an error and has no code.
 *
 * The catalog imports nothing, so it holds no dependency on error-cap. Pages for it are in `docs/errors/`,
 * written by `scripts/errors/render.mjs`.
 * @example
 * ```ts
 * import { IPC_ERRORS } from "@maverickcer/internal-package-contract/errors"
 *
 * const code = `${IPC_ERRORS.namespace}.CONFIG_INVALID`
 * if (error.identity.code === code) console.error(IPC_ERRORS.errors.CONFIG_INVALID.developerFix)
 * ```
 * @see specs/errors-inventory.md for each place in the code that produces one of these errors.
 */
export declare const IPC_ERRORS: {
  readonly namespace: "INTERNAL_PACKAGE_CONTRACT"
  readonly docsBase: "https://maverickcer.github.io/internal-package-contract/errors"
  readonly owner: "internal-package-contract"
  readonly errors: { readonly [Code in IpcErrorCode]: IpcErrorEntry }
}
