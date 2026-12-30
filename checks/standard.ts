// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * The standard: every check a package must keep passing, as one map of check id to definition, in
 * schedule order. `contract.ts` wraps it for a consumer. `repo-contract.config.ts` composes IPC's
 * own self-contract from the same functions, leaving out the checks that need a `dist/` or a
 * published package.
 *
 * Declaration order is the schedule. First the writers: `ApiDocs`, `ApiDocsReport`,
 * `ReadmeExample`, `Lint`, `Format`, `Schema`. Then the `Build` barrier. Then the readers,
 * concurrent except where `isolated` or `dependsOn` says otherwise, with `Mutation` last. Each
 * check's own header says what it reads and what fails it. Tool configs are resolved when this
 * function runs, with the package as the working directory.
 * @returns A fresh check map, each policy wrapped so a failure leads with the error its tool died
 *   with.
 */
import { format, lint, typecheck } from "repo-contract/presets"
import { ACCESSIBILITY_CHECK } from "./accessibility.js"
import { API_CONTRACT_CHECK } from "./api-contract.js"
import { createArchitectureCheck } from "./architecture.js"
import { createBehaviorChangesCheck } from "./behavior-changes.js"
import { createBenchmarkComplexityCheck } from "./benchmark-complexity.js"
import { createBenchmarkCoverageCheck } from "./benchmark-coverage.js"
import { createBenchmarkGuidesCheck } from "./benchmark-guides.js"
import { ARETHETYPESWRONG_CHECK } from "./arethetypeswrong.js"
import { PACKAGING_CHECK } from "./packaging.js"
import { BRANCH_PROTECTION_CHECK } from "./branch-protection.js"
import { createBundledDependenciesCheck } from "./bundled-dependencies.js"
import { createCodeRabbitCheck } from "./coderabbitai.js"
import { createCommitsCheck } from "./commits.js"
import { COVERAGE_CHECK } from "./coverage.js"
import { CRAP_CHECK } from "./crap.js"
import { createDeadCodeCheck } from "./dead-code.js"
import { createDistNoUrlsCheck } from "./dist-no-urls.js"
import { createBuiltChunksCheck } from "./built-chunks.js"
import { DUPLICATION_CHECK } from "./duplication.js"
import { DOCS_FRAGMENTS_CHECK } from "./docs-fragments.js"
import { createProseCheck } from "./prose.js"
import { createDocsLinksCheck } from "./docs-links.js"
import { createDocumentedImportsCheck } from "./documented-imports.js"
import { createSiblingRangesCheck } from "./sibling-ranges.js"
import { createDocsMarkdownCheck } from "./docs-markdown.js"
import { createEngineMatrixCheck } from "./engine-matrix.js"
import { createPackedConsumerCheck } from "./packed-consumer.js"
import { createGitHooksCheck } from "./git-hooks.js"
import { createAdoptionModeCheck } from "./adoption-mode.js"
import { wrapWithErrorHeadline } from "./shared.js"
import { createEnvContractCheck } from "./env-contract.js"
import { createDocCommentsCheck } from "./doc-comments.js"
import { createTypedocConfigCheck } from "./typedoc-config.js"
import { createGeneratedRegionsCheck } from "./generated-regions.js"
import { createPromptBlocksCheck } from "./prompt-blocks.js"
import { createLandingPageCheck } from "./landing-page.js"
import { createReadmeStructureCheck } from "./readme-structure.js"
import { createScorecardWorkflowCheck } from "./scorecard-workflow.js"
import { createCleanCheckoutCheck } from "./clean-checkout.js"
import { GIT_HYGIENE_CHECK } from "./git-hygiene.js"
import { createGithubActionsCheck } from "./github-actions.js"
import { createManagedFilesCheck } from "./managed-files.js"
import { createMutationCheck } from "./mutation.js"
import { createNoMinifyCheck } from "./no-minify.js"
import { createPinConsistencyCheck } from "./pin-consistency.js"
import { createLockfileAgreementCheck } from "./lockfile-agreement.js"
import { createNpmScriptCheck } from "./npm-script.js"
import { createSecurityDepsCheck } from "./security-deps.js"
import { createSecurityDevDepsCheck } from "./security-dev-deps.js"
import { createSecuritySecretsCheck } from "./security-secrets.js"
import { createSourceRulesCheck } from "./source-rules.js"
import { createSuppressionsCheck } from "./suppressions.js"
import { createSurfaceContractCheck } from "./surface-contract.js"
import { createCodeScanningCheck } from "./code-scanning.js"
import { createSecuritySocketCheck } from "./security-socket.js"
import type { Env } from "./shared.js"
import { wrapWithTimeLimit } from "./environment-exceptions.js"
import { createLicensesCheck } from "./licenses.js"
import { createTestsCheck } from "./tests.js"

/**
 * One minute. The checks that wait on another service (a registry, GitHub, Socket, a linked site) are stopped at a
 * limit of a few to thirty of these, well past a normal run, so a hung connection cannot hold a run open.
 */
const MINUTE = 60_000

/**
 * @param env - the environment the checks that read variables judge by (`IPC_MUTATION_SHARD`, `IPC_MUTATION_REPORT`,
 *   `CI`); the caller passes it, since shipped code never reads `process.env`.
 * @returns every standard check, by id.
 */
export function createStandardChecks(env: Env) {
  return wrapWithErrorHeadline({
    // (Writers)
    ApiDocs: createNpmScriptCheck({ script: "docs:api", label: "API docs" }),
    // The committed `docs/api-report/*` Markdown must match what `docs:api:report` produces now.
    // `mustNotChange` reruns the consumer's own script and fails if it touches the watched path.
    ApiDocsReport: createNpmScriptCheck({
      script: "docs:api:report",
      label: "API docs report",
      mustNotChange: ["docs/api-report"],
    }),
    // Package-specific: extracts named sections from a consumer's own example CLI output and
    // diffs them against README prose unique to that package. That is too bespoke to centralize the
    // way Schema and Docs are. So this gates whatever the consumer's script does, the fallback the
    // maintainer chose over moving that logic here.
    ReadmeExample: createNpmScriptCheck({
      script: "verify:readme-example",
      label: "README example freshness",
    }),
    Lint: lint(),
    Format: { ...format, run: ["prettier", "--check", "."] },
    Schema: createNpmScriptCheck({ script: "schema", label: "Schema", mustNotChange: ["schemas"] }),

    // (Build barrier)
    Build: {
      ...createNpmScriptCheck({ script: "build", label: "Build", whenMissing: "fail" }),
      isolated: true,
    },

    // (Readers)
    // Needs `dist/.dts/`, unlike the TypeDoc-based checks above, which read source directly.
    // Declaration order (writers, then the Build barrier) produces a fresh build, so no
    // `dependsOn` is needed. See checks/api-contract.ts for what the diff decides.
    ApiContract: API_CONTRACT_CHECK,
    // The same semver gate for the rest of the public surface: CLI help, exported schemas, the Action.
    SurfaceContract: createSurfaceContractCheck(),
    // What neither of the two can see: another result behind the same type.
    BehaviorChanges: createBehaviorChangesCheck(),
    // The rules for `src/` again, whatever the package's own ESLint config leaves out.
    SourceRules: createSourceRulesCheck(),
    Typecheck: typecheck,
    // The same type check on only what git tracks: a file hidden by .gitignore passes everything else.
    CleanCheckout: createCleanCheckoutCheck(),
    // `isolated`: Vitest with V8 coverage instrumentation is the heaviest check. A consumer's
    // subprocess-spawning integration tests flake under CPU contention from a concurrent jscpd,
    // knip or depcruise. Examples: a real `npm pack`, a spawned CLI, a full
    // `ts-json-schema-generator` program. Running it alone trades ~40s of wall time for a
    // trustworthy signal.
    Tests: { ...createTestsCheck(), isolated: true },
    Architecture: createArchitectureCheck(),
    GithubActions: wrapWithTimeLimit("GithubActions", createGithubActionsCheck(env), 10 * MINUTE),
    GitHygiene: GIT_HYGIENE_CHECK,
    GitHooks: createGitHooksCheck(),
    LandingPage: createLandingPageCheck(),
    AdoptionMode: createAdoptionModeCheck(),
    GeneratedRegions: createGeneratedRegionsCheck(),
    // `dependsOn`: it reads the `current.*` API files ApiContract rewrites, so a fixed comment is seen at once.
    DocComments: { ...createDocCommentsCheck(), dependsOn: ["ApiContract"] as const },
    // Static, so a dropped plugin or tag fails before `ApiDocs` builds the site and `Accessibility` scans it.
    TypeDocConfig: createTypedocConfigCheck(),
    PromptBlocks: createPromptBlocksCheck(),
    EnvContract: createEnvContractCheck(),
    ReadmeStructure: createReadmeStructureCheck(),
    ScorecardWorkflow: createScorecardWorkflowCheck(),
    EngineMatrix: createEngineMatrixCheck(),
    ManagedFiles: createManagedFilesCheck(),
    PinConsistency: createPinConsistencyCheck(),
    LockfileAgreement: createLockfileAgreementCheck(),
    // Asks the registry once per sibling a day (outside a release run); a registry that does not answer is "not
    // verified", never a fail, except in a release run.
    SiblingRanges: wrapWithTimeLimit("SiblingRanges", createSiblingRangesCheck(env), 5 * MINUTE),
    BranchProtection: wrapWithTimeLimit("BranchProtection", BRANCH_PROTECTION_CHECK, 5 * MINUTE),
    Coverage: { ...COVERAGE_CHECK, dependsOn: ["Tests"] as const },
    Crap: { ...CRAP_CHECK, dependsOn: ["Coverage"] as const },
    Size: createNpmScriptCheck({ script: "size", label: "Size" }),
    // All three gate what ships: the build output the Build barrier above produced. NoMinify and
    // BuiltChunks have no exceptions. Every URL DistNoUrls finds needs a record in the consumer's registry
    // `.repo-contract/exceptions/dist-urls.json` (see checks/dist-no-urls.ts).
    NoMinify: createNoMinifyCheck(),
    DistNoUrls: createDistNoUrlsCheck(),
    BuiltChunks: createBuiltChunksCheck(),
    Duplication: DUPLICATION_CHECK,
    Packaging: { ...PACKAGING_CHECK, dependsOn: ["Tests"] as const },
    // Reads only package.json, so it waits for nothing. It gates the manifest npm would publish.
    BundledDependencies: createBundledDependenciesCheck(),
    // `dependsOn: ["Tests"] as const`: this packs a tarball, and a consumer's install-and-run
    // integration tests can pack too. Running them in turn keeps them from racing under load.
    TypeResolution: { ...ARETHETYPESWRONG_CHECK, dependsOn: ["Tests"] as const },
    PackedConsumer: {
      ...wrapWithTimeLimit("PackedConsumer", createPackedConsumerCheck(), 15 * MINUTE),
      dependsOn: ["Tests"] as const,
    },
    Licenses: createLicensesCheck(),
    DocsMarkdown: createDocsMarkdownCheck(),
    BenchmarkGuides: createBenchmarkGuidesCheck(),
    BenchmarkComplexity: createBenchmarkComplexityCheck(),
    // `dependsOn`: it reads the `current.*` API files ApiContract rewrites, so it waits for them. Ordering only:
    // it still runs when ApiContract fails, and builds nothing itself.
    BenchmarkCoverage: { ...createBenchmarkCoverageCheck(), dependsOn: ["ApiContract"] as const },
    DocsLinks: wrapWithTimeLimit("DocsLinks", createDocsLinksCheck(env), 30 * MINUTE),
    DocsFragments: DOCS_FRAGMENTS_CHECK,
    DocumentedImports: createDocumentedImportsCheck(),
    Prose: createProseCheck(),
    // No dependsOn: declaration order runs writers (ApiDocs among them), then the Build barrier,
    // then readers. So docs/api/ is fresh before this reader runs. repo-contract registers
    // `accessibility,` the same plain way.
    Accessibility: ACCESSIBILITY_CHECK,
    SecurityDeps: wrapWithTimeLimit("SecurityDeps", createSecurityDepsCheck(), 10 * MINUTE),
    SecurityDevDeps: wrapWithTimeLimit(
      "SecurityDevDeps",
      createSecurityDevDepsCheck(),
      10 * MINUTE,
    ),
    SecuritySecrets: createSecuritySecretsCheck(),
    SecuritySocket: wrapWithTimeLimit(
      "SecuritySocket",
      createSecuritySocketCheck(env),
      30 * MINUTE,
    ),
    // Rejects the open GitHub code-scanning alerts of this ref (`gh` locally, GH_TOKEN in CI), waiving
    // only the ones in development-only code via the committed registry.
    CodeScanning: wrapWithTimeLimit("CodeScanning", createCodeScanningCheck(), 15 * MINUTE),
    // Every suppression comment is read back as evidence, and must give its reason (or have a record).
    Suppressions: createSuppressionsCheck(),
    DeadCode: createDeadCodeCheck(),
    Commits: createCommitsCheck(),
    // Declared late among the readers; only `Mutation`'s barrier follows. A real review is a
    // minutes-long network round trip, the slowest reader by far. So every fast, deterministic
    // verdict surfaces before it. It is not `isolated`, unlike `Tests` and `Mutation`: it waits on
    // the network instead of saturating cores. repo-contract registers `coderabbitai,` the same
    // way. When it cannot run (CI, no CLI installed, a detached checkout) it warns on every run, by
    // design: see checks/coderabbitai.ts.
    CodeRabbit: createCodeRabbitCheck(),
    Mutation: { ...createMutationCheck(env), isolated: true },
  })
}
