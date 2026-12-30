// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The error catalog of internal-package-contract. A plain object with the shape of the options of
// `defineErrors` from @maverickcer/error-cap, so the release that adds error-cap wraps it in
// `defineErrors(IPC_ERRORS)` and changes nothing else. It imports nothing.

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
export const IPC_ERRORS = {
  namespace: "INTERNAL_PACKAGE_CONTRACT",
  docsBase: "https://maverickcer.github.io/internal-package-contract/errors",
  owner: "internal-package-contract",
  errors: {
    COMMAND_UNKNOWN: {
      category: "validation",
      publicMessage: "That command does not exist.",
      troubleshooting: {
        text: "Run `internal-package-contract --help` to see the commands, then type one of them.",
        action: "fix-input",
      },
      developerFix:
        "Use a name from `--help`; the error names the closest match. Call the command from a package script, where a misspelling shows in review, and not from text typed at the prompt.",
      retry: { retryable: false, reason: "the-input-is-wrong" },
    },
    ARGUMENT_INVALID: {
      category: "validation",
      publicMessage: "A command-line argument is missing, unknown, repeated or not valid.",
      troubleshooting: {
        text: "Read the usage text printed with the error, correct the argument, and run the command again.",
        action: "fix-input",
      },
      developerFix:
        "Pass the arguments the command's usage text lists. Each message names the argument and what it needs: a value, one of two exclusive flags, a release tag such as v0.12.0, a check name from the declared list. Keep the commands in package scripts so one reviewed line holds the arguments.",
      retry: { retryable: false, reason: "the-input-is-wrong" },
    },
    OPTION_INVALID: {
      category: "configuration",
      publicMessage: "A setting of the contract is not valid.",
      troubleshooting: {
        text: "Open the setting the message names, set a value it allows, and run the command again.",
        action: "fix-input",
      },
      developerFix:
        'Fix the setting the message names: a key under "internal-package-contract" in package.json, an optional check name, `IPC_LOGS`, `IPC_MUTATION_SHARD` or `ambientCapabilities`. The message lists the values it accepts. Keep every setting in package.json, where the contract reads and validates it, and set an environment variable only for one run.',
      retry: { retryable: false, reason: "the-setting-is-wrong" },
    },
    CONFIG_INVALID: {
      category: "configuration",
      publicMessage: "A file the contract reads is not valid.",
      troubleshooting: {
        text: "Open the file the message names, fix what it points at, and run the command again.",
        action: "fix-input",
      },
      developerFix:
        "Fix the file the message names: it is not valid JSON or YAML, a field has the wrong type, or a required field is absent. Package.json, docs/surface.json, docs/skill.json, the landing page content, the adoption file, the declined-majors file and the size budgets are the usual ones. Edit these files by hand only for their own fields, and let the generators write the rest.",
      retry: { retryable: false, reason: "the-file-is-wrong" },
    },
    FILE_NOT_FOUND: {
      category: "not-found",
      publicMessage: "A file or folder the command needs is missing.",
      troubleshooting: {
        text: "Create or build what the message names, then run the command again.",
        action: "fix-input",
      },
      developerFix:
        "Create the file or folder the message names, or run the step that builds it first (for example the package build, the tests with coverage, or `size --json`). Run the commands in the order the scripts list, so a built file exists before the command that reads it.",
      retry: { retryable: false, reason: "create-the-file-first" },
    },
    BASELINE_CORRUPT: {
      category: "integrity",
      publicMessage: "The committed API or surface baseline is damaged.",
      troubleshooting: {
        text: "Restore the baseline files from git, or regenerate them with `internal-package-contract update-baseline`.",
        action: "fix-input",
      },
      developerFix:
        "Restore `.repo-contract/api-contract/<target>/` and the surface baseline from a known-good commit, or run `internal-package-contract update-baseline` and review the diff. The checks read the baseline from git history on purpose and refuse a working-tree copy. Never edit a baseline file by hand: its recorded hashes fail on any edit.",
      retry: { retryable: false, reason: "restore-the-baseline" },
    },
    BASELINE_UPDATE_REFUSED: {
      category: "conflict",
      publicMessage: "The baseline was not updated, because that would move it backwards.",
      troubleshooting: {
        text: "Set package.json to a version that is not older than the committed baseline, then run `update-baseline` again.",
        action: "fix-input",
      },
      developerFix:
        "Give package.json a version that parses as major.minor.patch and is not older than the baseline's version. If the baseline records a version that does not parse, regenerate it from a known-good commit. Change the version through the release flow so it only moves forward.",
      retry: { retryable: false, reason: "fix-the-version" },
    },
    WORKTREE_DIRTY: {
      category: "conflict",
      publicMessage: "The command would overwrite files that have uncommitted changes.",
      troubleshooting: {
        text: "Commit or stash the files the message lists, then run the command again.",
        action: "fix-input",
      },
      developerFix:
        "Commit or stash the listed files. The command refuses to start over them so that its result is one diff you can review and undo with `git restore .`. Run `init`, `upgrade` and `add` on a clean tree, as the first step of the change.",
      retry: { retryable: false, reason: "commit-or-stash-first" },
    },
    GIT_UNAVAILABLE: {
      category: "unavailable",
      publicMessage: "Git could not answer.",
      troubleshooting: {
        text: "Check that git is installed and that this folder is a git work tree (`git status`), then run the command again.",
        action: "fix-input",
      },
      developerFix:
        "Install git, run the command inside a work tree (`git init` makes one), and make sure `git status` works there. A shallow clone is enough for most commands. Run the contract from the repository root in CI, after the checkout step.",
      retry: { retryable: false, reason: "fix-git-first" },
    },
    GIT_REF_NOT_FOUND: {
      category: "not-found",
      publicMessage: "The branch or commit to compare with was not found.",
      troubleshooting: {
        text: "Fetch the base branch (for example `git fetch origin main`) or name a base with `--base <ref>`, then run the command again.",
        action: "fix-input",
      },
      developerFix:
        "Fetch the base branch, or pass `--base <ref>` with a ref that exists. In CI, fetch the base with enough history (`fetch-depth: 0`, or a fetch of the base branch). A fresh clone has no `origin/main` until it is fetched.",
      retry: { retryable: false, reason: "fetch-the-base-first" },
    },
    REPOSITORY_UNRESOLVED: {
      category: "configuration",
      publicMessage: "The GitHub owner and repository could not be worked out.",
      troubleshooting: {
        text: "Add a `repository` field to package.json, add an `origin` remote that points at GitHub, or pass `--owner <github owner>`.",
        action: "fix-input",
      },
      developerFix:
        'Set "repository" in package.json to the GitHub URL, or add the `origin` remote. Both are read; the remote is used when package.json names none. Keep "repository" in package.json so every command and check finds the same owner.',
      retry: { retryable: false, reason: "name-the-repository" },
    },
    RELEASE_NOT_FOUND: {
      category: "not-found",
      publicMessage: "No release of internal-package-contract was found.",
      troubleshooting: {
        text: "Pass the release tag with `--tag vX.Y.Z` and run the command again.",
        action: "fix-input",
      },
      developerFix:
        "Pass `--tag vX.Y.Z` with a tag that exists in the source repository. The lookup lists the tags with git, so it also fails when git cannot reach GitHub. Pin the tag in package.json after the first run, so later commands need no lookup.",
      retry: { retryable: "unknown", reason: "tag-lookup-may-be-transient" },
    },
    TOOL_NOT_INSTALLED: {
      category: "unavailable",
      publicMessage: "A program the command needs is not installed.",
      troubleshooting: {
        text: "Install the program the message names (for example git, gh, npm or Chrome), make sure it is on PATH, then run the command again.",
        action: "fix-input",
      },
      developerFix:
        "Install the program and put it on PATH. For the packages IPC depends on, run `npm install` so `node_modules/.bin` holds them; `npm run` puts that folder on PATH and a bare `node` call does not. List the system programs a package needs (git, gh, a browser) in its contributing guide, and install them in the CI image.",
      retry: { retryable: false, reason: "install-the-program" },
    },
    SERVICE_AUTH_REQUIRED: {
      category: "authentication",
      publicMessage: "A service the command calls needs a sign-in or a token.",
      troubleshooting: {
        text: "Sign in to the service the message names (`gh auth login`, `coderabbit auth login`) or set its token, then run the command again.",
        action: "sign-in",
      },
      developerFix:
        "Sign in locally, or pass the token to CI through the job's environment (GH_TOKEN with `permissions: security-events: read`, the Socket key). The consumer passes the credential; the contract reads it from the environment and never stores it. A check that needs no sign-in to be useful records the missing key as an accepted environment exception.",
      retry: { retryable: false, reason: "sign-in-first" },
    },
    SERVICE_ACCESS_DENIED: {
      category: "authorization",
      publicMessage: "The signed-in account may not read what the command asked for.",
      troubleshooting: {
        text: "Use an account or token with read access to this repository, then run the command again.",
        action: "use-another-method",
      },
      developerFix:
        "Give the account or token the read scope the message names (for code scanning alerts: `security-events: read`). Use a token scoped to this one repository, so denied access shows up as a missing permission and not as a missing repository.",
      retry: { retryable: false, reason: "grant-access-first" },
    },
    GITHUB_API_FAILED: {
      category: "network",
      publicMessage: "GitHub did not answer the request.",
      troubleshooting: {
        text: "Check that `gh` is signed in and that github.com is reachable, then run the command again.",
        action: "check-connection",
      },
      developerFix:
        "Run `gh api <path>` from the same shell to see GitHub's own reply. A repository that is private, renamed or missing returns the same failure as an outage. Calls stop at their time limit, so a slow network reports as this error; retry from a better connection.",
      retry: { retryable: "unknown", reason: "outage-or-wrong-repository" },
    },
    GITHUB_RESULT_TRUNCATED: {
      category: "resource-exhausted",
      publicMessage: "GitHub returned more results than the command reads, so it judged none.",
      troubleshooting: {
        text: "Close or dismiss alerts until the open count is under the limit the message names, then run the command again.",
        action: "fix-input",
      },
      developerFix:
        "Reduce the open results below the limit the message names. The command refuses to judge a cut-off list, because a missing page could hide the one finding that matters. Review alerts as they appear, so the count never reaches the limit.",
      retry: { retryable: false, reason: "reduce-the-results" },
    },
    NETWORK_UNREACHABLE: {
      category: "network",
      publicMessage: "A service could not be reached over the network.",
      troubleshooting: {
        text: "Check the network connection and any proxy, then run the command again.",
        action: "check-connection",
      },
      developerFix:
        "Check that this machine can reach the host the message names (registry.npmjs.org, the Socket API, GitHub, an external link). The contract's outbound hosts are listed in the Outbound connections section of SECURITY.md. Where a host is blocked on purpose, record an environment exception for the check that needs it; it warns locally and fails under `--strict` until a record accepts it.",
      retry: { retryable: true, reason: "network-may-recover" },
    },
    COMMAND_FAILED: {
      category: "runtime",
      publicMessage: "A command that this one runs exited with an error.",
      troubleshooting: {
        text: "Read the output the failed command printed above this message, fix what it reports, then run the command again.",
        action: "fix-input",
      },
      developerFix:
        "Run the failed command by itself (the message names it) and fix its own error. `init` and `upgrade` stop at the first failing step and commit nothing; `git restore .` undoes the run. Keep the package's install, build and test scripts passing on a clean checkout, so a step never fails for a reason that was already there.",
      retry: { retryable: false, reason: "fix-the-failed-command" },
    },
    COMMAND_NOT_COMPLETED: {
      category: "unavailable",
      publicMessage: "A command did not run to the end.",
      troubleshooting: {
        text: "Check that the command is installed and on PATH and that the network answers, then run it again.",
        action: "retry",
      },
      developerFix:
        "The command could not start, or it ran past the step's time limit and was stopped. Run it by hand to see which. Install it or fix PATH for the first; use a faster network or run the step by hand for the second. Run long steps from CI, where the network and the tools are the same each time.",
      retry: { retryable: "unknown", reason: "could-not-start-or-timed-out" },
    },
    COMMAND_TIMED_OUT: {
      category: "timeout",
      publicMessage: "A check ran for its time limit and was stopped.",
      troubleshooting: {
        text: "Check that this machine can reach the service the check calls, then run the check again.",
        action: "retry-later",
      },
      developerFix:
        "Check the network path to the service the check calls, then run the check again. A package that needs a longer limit sets a larger `timeoutMs` with `createCheckWithEvidence`. A check stopped at its limit says nothing about the code, so it warns locally and fails under `--strict` until an environment exception records it.",
      retry: { retryable: true, reason: "limit-reached" },
    },
    TOOL_OUTPUT_INVALID: {
      category: "serialization",
      publicMessage: "A tool printed output the contract could not read.",
      troubleshooting: {
        text: "Run the command the message names, read what it prints, fix its own error, then run the check again.",
        action: "fix-input",
      },
      developerFix:
        "Run the tool by hand and read its output. A crash that leaves a stack trace on stderr and nothing on stdout is the usual cause, and so is an old version of the tool that prints a different shape. Keep the tools at the versions the contract installs, so their output keeps the shape the checks read.",
      retry: { retryable: false, reason: "fix-the-tool-first" },
    },
    CHECK_COULD_NOT_RUN: {
      category: "runtime",
      publicMessage: "A check could not run, so it judged nothing.",
      troubleshooting: {
        text: "Read the reason the message gives, fix it, and run the check again.",
        action: "fix-input",
      },
      developerFix:
        "Fix the reason the message gives: the check's wrapper script reported `{ ok: false }`, or evidence the check needs (a test report, a coverage file) is absent. The check fails closed, because a run that judged nothing must not read as a pass. Run the checks in their declared order, so each one's input exists.",
      retry: { retryable: "unknown", reason: "depends-on-the-reason" },
    },
    CHECK_NOT_EVALUATED: {
      category: "unavailable",
      publicMessage: "A check could not look at its subject on this machine.",
      troubleshooting: {
        text: "Do what the message says to enable the check here, or accept the gap in `.repo-contract/exceptions/environment.json`.",
        action: "fix-input",
      },
      developerFix:
        "Enable the check (install the browser, sign in to gh, fetch the base branch, set the Socket key) or add a record `environment:<Check>:<code>` to `.repo-contract/exceptions/environment.json` with its reason and an expiry. The check warns locally and fails under `--strict` until a record accepts it. Keep each record's expiry short, so an accepted gap is looked at again.",
      retry: { retryable: "unknown", reason: "depends-on-the-environment" },
    },
    EXCEPTION_REGISTRY_INVALID: {
      category: "configuration",
      publicMessage: "An exception registry under `.repo-contract/` is not valid.",
      troubleshooting: {
        text: "Open the file the message names and fix each record it lists, or delete the file if the check writes it again.",
        action: "fix-input",
      },
      developerFix:
        "Fix every record the message lists: each needs its fields, a reason and a valid date, and its id must match the id derived from its content. The check fails on a registry it cannot load, since it cannot tell what is accepted. Add records through the check's own output, which prints the record to paste, and leave the id as printed.",
      retry: { retryable: false, reason: "fix-the-registry" },
    },
    FILE_WRITE_FAILED: {
      category: "runtime",
      publicMessage: "A file could not be written.",
      troubleshooting: {
        text: "Check that the file is writable and that the disk has room, then run the command again.",
        action: "retry",
      },
      developerFix:
        "Check permissions and free space for the path the message names. `add` writes every file together and puts each one back when a write fails, so a failure leaves the tree as it was. Keep generated and registry files out of read-only mounts.",
      retry: { retryable: "unknown", reason: "depends-on-the-disk" },
    },
    GENERATED_STALE: {
      category: "integrity",
      publicMessage: "A generated or managed file is out of date.",
      troubleshooting: {
        text: "Run the command the message names (for example `internal-package-contract generate`) and commit the result.",
        action: "fix-input",
      },
      developerFix:
        "Run the command the message names and commit what it writes. The `--check` modes compare the committed text with what the generator would write, so the fix is always to regenerate, never to edit by hand. Run the generators in the `version` and release scripts, so no commit leaves them behind.",
      retry: { retryable: false, reason: "regenerate-first" },
    },
    COMPILER_UNAVAILABLE: {
      category: "unavailable",
      publicMessage: "The TypeScript compiler API is not available.",
      troubleshooting: {
        text: "Install a TypeScript 5 or 6 compiler next to this package, then run the command again.",
        action: "fix-input",
      },
      developerFix:
        "Provide TypeScript 5 or 6: `npm install --save-dev typescript@npm:@typescript/typescript6`, which swaps `tsc` for `tsc6`. To keep TypeScript 7's `tsc`, also add `@typescript/native@npm:typescript@^7`. TypeScript 7 has no classic compiler API, which the scanners and the affected-scope analysis read.",
      retry: { retryable: false, reason: "install-the-compiler" },
    },
    BUNDLE_FAILED: {
      category: "runtime",
      publicMessage: "The built files could not be bundled.",
      troubleshooting: {
        text: "Build the package again, fix the import the message names, then run the command again.",
        action: "fix-input",
      },
      developerFix:
        "Build the package, then fix the import the message names: the bundle must resolve as an app would resolve it, and an IIFE bundle must assign an object to its global name. Keep the package's entry points free of imports an app's bundler cannot resolve.",
      retry: { retryable: false, reason: "fix-the-import" },
    },
    API_EXTRACTOR_FAILED: {
      category: "runtime",
      publicMessage: "API Extractor reported errors for the package.",
      troubleshooting: {
        text: "Read the `[api-extractor]` lines printed above, fix what they report, build the package, then run the command again.",
        action: "fix-input",
      },
      developerFix:
        "Fix the errors API Extractor printed (usually a missing export, an unresolved type or a bad TSDoc tag), build, and run again. Build before the api-contract check, and keep the public types exported, so the extractor reads the same entry point each time.",
      retry: { retryable: false, reason: "fix-the-reported-errors" },
    },
    SUITE_INVALID: {
      category: "configuration",
      publicMessage: "A benchmark suite is not valid or could not be loaded.",
      troubleshooting: {
        text: "Fix each problem the message lists in the suite, then run the command again.",
        action: "fix-input",
      },
      developerFix:
        "Fix each listed problem in `benchmarks/<suite>/suite.mjs`. A suite exports its definition as default and only declares its benchmarks at the top level: start servers and timers inside a benchmark, and never call `process.exit`. The loader stops a suite that has not loaded after its time limit.",
      retry: { retryable: false, reason: "fix-the-suite" },
    },
    MUTATION_REPORT_INVALID: {
      category: "integrity",
      publicMessage: "The mutation report cannot be used as evidence.",
      troubleshooting: {
        text: "Run the mutation suite on this checkout so it writes a fresh report, then run the command again.",
        action: "retry",
      },
      developerFix:
        "Run the mutation suite on this checkout, or build the report from the same plan and files. A report is accepted only when it has the report's shape, covers the files the plan mutates, and was made from the text in this checkout. A badge is never written from a missing report.",
      retry: { retryable: false, reason: "make-a-fresh-report" },
    },
    UNEXPECTED_ERROR: {
      category: "runtime",
      publicMessage: "The command stopped on an error it does not handle.",
      troubleshooting: {
        text: "Run the same command again. If it stops the same way, report it with the output above.",
        action: "contact-support",
      },
      developerFix:
        "Read the stack printed with the error and report it at the repository's issue tracker with the output and the command. Secret values from the environment are redacted from that output. Each error that can happen on purpose has its own code; this one marks a defect, so add a code and a test for the case once it is understood.",
      retry: { retryable: "unknown", reason: "unexpected-error" },
    },
  },
}
