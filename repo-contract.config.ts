/**
 * This package's own self-contract, run by `npm run contract` (`scripts/run-contract.mjs`). Each check
 * runs its real `run` and `policy`, the same way a consumer such as env-cap or data-cap runs it.
 *
 * It is separate from `contract.ts`, which is the product: the contract a consumer runs against its
 * own tree. This package ships raw `.ts` source with no `dist/` and no build script (`package.json`
 * `exports` point at `.ts` files). `Build`, `Packaging` and `TypeResolution` would be vacuous or
 * wrong here, so they are not declared.
 *
 * Unlike `contract.ts`, it has no writer phase and no `Build` barrier. Every check here only reads,
 * including `Lint` (`--format json`) and `Format` (`--check .`), which run the same way in
 * `contract.ts`. So no check can race a rewrite. `Coverage` and `Crap` still `dependsOn` `Tests`, because they read
 * the artifacts `Tests` writes.
 *
 * What this file declares beyond the shared checks:
 * - `SurfaceContract`: this package's CLI help, exit codes, schemas and `action.yml` against the
 *   baseline of the last release.
 * - `CodeScanning`: the open CodeQL alerts of this ref. Default setup is enabled on the repository.
 * - `EnvContract`: `ci/env.schema.ts`.
 * - `GitHooks`: a clone that runs the hooks. Not judged in CI.
 * - `GeneratedRegions`: the README's `supported-versions` region against `package.json`.
 * - `LockfileAgreement`: `package.json` against the root entry of `package-lock.json`.
 *
 * What it leaves out of `createStandardChecks`, and why (every omission, so nothing is missing by accident):
 * - `Build`, `NoMinify`, `DistNoUrls`, `BuiltChunks`: this package has no build and no `dist/`; it publishes its
 *   TypeScript source.
 * - `Size`: this package runs in Node at development time; no app bundles its code.
 * - `PackedConsumer`: it imports each export with plain Node, which refuses to strip types under `node_modules`
 *   (`ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING`). This package's `.ts` entries are loaded through `tsx`
 *   (`bin/contract.mjs`) or a consumer's own TypeScript tooling, and its config exports (`tsconfig.json`,
 *   `config/markdownlint.jsonc`, the TypeDoc plugins) are read by the tools they configure, not imported.
 * - `TypeResolution`: `@arethetypeswrong/cli` judges built declaration files. The exports here are TypeScript
 *   sources and config files, so its findings (CommonJS resolution of an ESM-only package, no types for a JSON or
 *   ESLint config) describe no import a consumer makes.
 * - `Packaging`: publint's one finding is `template/package/package.json`, the manifest `init` copies into a new
 *   package; Node never reads it from here.
 * - `TypeDocConfig`: this package builds no API site, so it has no `typedoc.json` to check; the bundled
 *   `config/typedoc.json` it ships is pinned by test/typedoc-config.test.ts.
 * - `ApiContract`, `ApiDocs`, `ApiDocsReport`, `DocComments`, `Schema`, `ReadmeExample`: consumers import this package's raw
 *   TypeScript by path (`checks/*`, `./benchmark` and the other exports), and there is no build that emits the
 *   declarations API Extractor reads. Those exports are not diffed; docs/release.md, "Stability", says review decides. The
 *   CLI surface is what `SurfaceContract` guards.
 * - `SourceRules`: this package has no `src/`. `eslint.self.config.mjs` holds the same rules for its own folders.
 * - `ReadmeStructure`: this README keeps a shorter layout (one install, one quick start, what a package gets, links)
 *   than the ten sections the check asks of a package's README.
 * - `LandingPage`, `Accessibility`: this repository has no landing page (`docs/site.json`) and builds no docs site.
 * - `PinConsistency`, `ManagedFiles`: judge a consumer's pin of this package and the files it manages there;
 *   this repository is the source of both, not a consumer, so each would pass vacuously.
 * - `BenchmarkCoverage`, `BenchmarkComplexity`: the suites under `benchmarks/` are committed, but their
 *   `results.json` is not (`npm run benchmark` writes it).
 * - `AdoptionMode`, `PromptBlocks`: this package is not adopting its own standard and has no scaffold prompts;
 *   each would pass vacuously.
 * - `CodeRabbit`: the review bot is configured per consumer repository, not here.
 *
 * This repository has no `src/`: its real code lives in `checks/`, `scripts/` and `bin/` (the scope
 * in `scope.mjs`, mirrored by `vitest.config.ts`'s coverage scope and `stryker.config.mjs`'s `mutate`).
 * `Architecture`, `Crap` and `Duplication` each pass `"src"` as the scan path in their `run`. The
 * `...OverScope` helpers below retarget them at those trees, minus the process entry points
 * `scope.mjs` names. That is the `run` override `contract.ts` documents for a consumer that differs
 * from a preset's default.
 *
 * `Mutation` is `isolated: true` and declared last, as in `contract.ts`. Stryker spawns its own
 * worker pool, and every other reader has finished before it starts. That includes `Lint`, which
 * could otherwise scan Stryker's `.stryker-tmp/` sandbox copy mid-run.
 */
import crossSpawn, { sync as crossSpawnSync } from "cross-spawn"
import { defineRepoContract } from "repo-contract"
import type { CheckDefinitionConfig } from "repo-contract"
import { format, lint, typecheck } from "repo-contract/presets"
import { ENTRY_SHELLS, NON_RUNTIME, SCOPE_DIRS, SCOPE_FILES } from "./scope.mjs"
import { createArchitectureCheck } from "./checks/architecture.js"
import { createBranchProtection } from "./checks/branch-protection.js"
import { createCommitsCheck } from "./checks/commits.js"
import { COVERAGE_CHECK } from "./checks/coverage.js"
import { CRAP_CHECK } from "./checks/crap.js"
import { createDeadCodeCheck } from "./checks/dead-code.js"
import { DUPLICATION_IGNORE, DUPLICATION_CHECK } from "./checks/duplication.js"
import { DOCS_FRAGMENTS_CHECK } from "./checks/docs-fragments.js"
import { createProseCheck } from "./checks/prose.js"
import { createDocsLinksCheck } from "./checks/docs-links.js"
import { createDocumentedImportsCheck } from "./checks/documented-imports.js"
import { createDocsMarkdownCheck } from "./checks/docs-markdown.js"
import { createCleanCheckoutCheck } from "./checks/clean-checkout.js"
import { createCodeScanningCheck } from "./checks/code-scanning.js"
import { createEnvContractCheck } from "./checks/env-contract.js"
import { createGeneratedRegionsCheck } from "./checks/generated-regions.js"
import { createGitHooksCheck } from "./checks/git-hooks.js"
import { createLockfileAgreementCheck } from "./checks/lockfile-agreement.js"
import { createSurfaceContractCheck } from "./checks/surface-contract.js"
import { GIT_HYGIENE_CHECK } from "./checks/git-hygiene.js"
import { createGithubActionsCheck } from "./checks/github-actions.js"
import { createMutationCheck } from "./checks/mutation.js"
import { createSecurityDepsCheck } from "./checks/security-deps.js"
import { createSecurityDevDepsCheck } from "./checks/security-dev-deps.js"
import { createSecuritySecretsCheck } from "./checks/security-secrets.js"
import { createSecuritySocketCheck } from "./checks/security-socket.js"
import { createSiblingRangesCheck } from "./checks/sibling-ranges.js"
import { createSuppressionsCheck } from "./checks/suppressions.js"
import { createBehaviorChangesCheck } from "./checks/behavior-changes.js"
import { createBenchmarkGuidesCheck } from "./checks/benchmark-guides.js"
import { createBundledDependenciesCheck } from "./checks/bundled-dependencies.js"
import { createEngineMatrixCheck } from "./checks/engine-matrix.js"
import { createLicensesCheck } from "./checks/licenses.js"
import { createScorecardWorkflowCheck } from "./checks/scorecard-workflow.js"
import { createUpdateFramesCheck } from "./checks/update-frames.js"
import { createTestsCheck } from "./checks/tests.js"

/** A check's `run` array, which every check here writes as `[tool, "src", ...flags]`; `[tool, ...flags]` is what is left after the scan path. */
function getFlagsOf(check: CheckDefinitionConfig): string[] {
  return (check.run as readonly string[]).slice(2)
}

/** `flags` without `flag` and the value after it, wherever the pair sits. */
function getWithoutFlag(flags: readonly string[], flag: string): string[] {
  const at = flags.indexOf(flag)
  return at === -1 ? [...flags] : [...flags.slice(0, at), ...flags.slice(at + 2)]
}

/** Retargets `crap4ts` from the consumer's `src/` at this repository's own trees, leaving out the entry shells (see scope.mjs). */
function getCrapOverScope(check: CheckDefinitionConfig): CheckDefinitionConfig {
  return {
    ...check,
    run: [
      "crap4ts",
      ...SCOPE_DIRS,
      ...SCOPE_FILES,
      ...[...NON_RUNTIME, ...ENTRY_SHELLS].flatMap((glob) => ["--ignore", glob]),
      ...getFlagsOf(check),
    ],
  }
}

/**
 * Retargets `jscpd`, which takes the ignore globs as one comma-separated option, so the consumer run's own
 * `--ignore` pair is replaced by one that holds both lists.
 */
function getDuplicationOverScope(check: CheckDefinitionConfig): CheckDefinitionConfig {
  return {
    ...check,
    run: [
      "jscpd",
      ...SCOPE_DIRS,
      ...SCOPE_FILES,
      "--ignore",
      [...DUPLICATION_IGNORE, ...NON_RUNTIME, ...ENTRY_SHELLS].join(","),
      ...getWithoutFlag(getFlagsOf(check), "--ignore"),
    ],
  }
}

/** Retargets `depcruise`. */
function getArchitectureOverScope(check: CheckDefinitionConfig): CheckDefinitionConfig {
  // eslint.config.mjs imports the lint rules in scripts/eslint/, which nothing else does.
  return {
    ...check,
    run: ["depcruise", ...SCOPE_DIRS, ...SCOPE_FILES, "eslint.config.mjs", ...getFlagsOf(check)],
  }
}

export default defineRepoContract({
  spawn: crossSpawn,
  env: process.env,
  killProcessTree: crossSpawnSync,
  checks: {
    // This repository's own config adds the type-aware promise rules to the baseline (eslint.self.config.mjs).
    Lint: { ...lint(), run: ["eslint", "-c", "eslint.self.config.mjs", ".", "--format", "json"] },
    Format: { ...format, run: ["prettier", "--check", "."] },
    Typecheck: { ...typecheck, run: ["tsc", "--noEmit", "-p", "tsconfig.self.json"] },
    // `isolated`: the single heaviest check (Vitest with V8 coverage
    // instrumentation), same reasoning as `contract.ts`'s own `Tests`.
    Tests: { ...createTestsCheck(), isolated: true },
    Architecture: getArchitectureOverScope(createArchitectureCheck()),
    GithubActions: createGithubActionsCheck(process.env),
    GitHygiene: GIT_HYGIENE_CHECK,
    CleanCheckout: createCleanCheckoutCheck(),
    BranchProtection: createBranchProtection(),
    Coverage: { ...COVERAGE_CHECK, dependsOn: ["Tests"] },
    Crap: { ...getCrapOverScope(CRAP_CHECK), dependsOn: ["Coverage"] },
    Duplication: getDuplicationOverScope(DUPLICATION_CHECK),
    // Reads this repo's `.licensee.json` (OSI-approved plus Blue Oak Gold and a short allow-list of
    // public-domain or attribution-only licenses its tooling dependencies carry).
    Licenses: createLicensesCheck(),
    DocsMarkdown: createDocsMarkdownCheck(),
    DocsLinks: createDocsLinksCheck(process.env),
    SiblingRanges: createSiblingRangesCheck(process.env),
    DocsFragments: DOCS_FRAGMENTS_CHECK,
    DocumentedImports: createDocumentedImportsCheck(),
    GeneratedRegions: createGeneratedRegionsCheck(),
    Prose: createProseCheck(),
    // Same reviewed-exceptions filter contract.ts's own SecurityDeps uses (see
    // checks/security-deps.ts): dogfooded here rather than duplicated.
    SecurityDeps: createSecurityDepsCheck(),
    SecurityDevDeps: createSecurityDevDepsCheck(),
    SecuritySecrets: createSecuritySecretsCheck(),
    SecuritySocket: createSecuritySocketCheck(process.env),
    // Optional for a consumer; on here, so the update time frames in SECURITY.md hold for what IPC ships.
    UpdateFrames: createUpdateFramesCheck(),
    EngineMatrix: createEngineMatrixCheck(),
    BundledDependencies: createBundledDependenciesCheck(),
    BenchmarkGuides: createBenchmarkGuidesCheck(),
    ScorecardWorkflow: createScorecardWorkflowCheck(),
    Suppressions: createSuppressionsCheck(),
    DeadCode: createDeadCodeCheck(),
    Commits: createCommitsCheck(),
    SurfaceContract: createSurfaceContractCheck(),
    BehaviorChanges: createBehaviorChangesCheck(),
    CodeScanning: createCodeScanningCheck(),
    EnvContract: createEnvContractCheck(),
    GitHooks: createGitHooksCheck(),
    LockfileAgreement: createLockfileAgreementCheck(),
    Mutation: { ...createMutationCheck(process.env), isolated: true },
  },
})
