# Migrating between releases

Each section lists what a package does by hand to move to a release. `internal-package-contract upgrade <tag>`
does every step marked _automatic_.

## To 0.22.0

### The npm name is `@maverickcer/internal-package-contract`

The package is published on npm under the scope. The `internal-package-contract` command and the
`"internal-package-contract": { ... }` settings key in package.json keep the unscoped name.

Run 0.22.0's own `upgrade` in the package, from npm or from the release's tag:

```sh
npx -p @maverickcer/internal-package-contract@0.22.0 internal-package-contract upgrade v0.22.0
npx -p github:MaverickCER/internal-package-contract#v0.22.0 internal-package-contract upgrade v0.22.0
```

The installed `npx internal-package-contract upgrade v0.22.0` runs the older release's `upgrade`. It installs 0.22.0
under the old name, and the `sync` step then stops. A second run refuses to start over the changes the first one
left. Undo them with `git restore package.json package-lock.json .github/workflows`, then use a command above.

The scheduled pin sync (`sync-internal-package-contract.yml`) runs the installed release's `upgrade` too, so its run
for 0.22.0 fails the same way and opens no pull request. Upgrade by hand once; later releases sync again.

_Automatic_, in the files git tracks:

- the devDependency `internal-package-contract` becomes `@maverickcer/internal-package-contract`, with the same spec;
- import specifiers move to the scoped name: `"internal-package-contract/eslint"` becomes
  `"@maverickcer/internal-package-contract/eslint"`, and the same for `import()`, `require()` and `extends`;
- paths into the install move: `node_modules/internal-package-contract/` becomes
  `node_modules/@maverickcer/internal-package-contract/`.

Left as they are: the settings key, the `contract` script's `internal-package-contract` command, the `uses:` lines
that name the GitHub repository, `package-lock.json` (the install rewrites it) and `CHANGELOG.md`.

By hand: check any reference `upgrade` cannot see, such as an untracked file or a specifier built at run time. While
the dependency keeps the old name, `PinConsistency` fails and says to run `upgrade`, and `sync --apply` stops before
writing files that import the scoped name.

By hand, in each clone: git's settings are no tracked file, so `upgrade` leaves a hooks path that names
`node_modules/internal-package-contract/hooks`. That folder is gone under the scoped name, and git then runs no
hook. Run `npx internal-package-contract install-hooks` again for `core.hooksPath`. Where `contract-queue.hooksPath`
is set, point it at `node_modules/@maverickcer/internal-package-contract/hooks`. `GitHooks` fails while it names a
folder that does not exist or is not the bundled hooks.

### Exported names follow the naming rules

Every exported function is named for what it does, starting with a verb (`getExpectation`, not `expectationOf`).
Every exported constant is in capitals. A function that took more than three parameters takes one options object.
The old names are gone, with no aliases: an import of an old name fails to compile.

- Find them: run `npx tsc --noEmit` (or your build). Each old name fails as a missing export (TS2305 or TS2724).
- Fix each one: replace the old name with the new one from the table. "Import from" is the subpath after
  `@maverickcer/internal-package-contract`. A member is renamed where you read or write it; an option is renamed
  where you pass it.
- A benchmark suite that gives `input` is refused, and `defineSuite`'s message names the new key,
  `createInput`. The engine calls `call(...createInput(n, variantOptions))`.

| Import from                                    | Old name                     | New name                          | What                                                               |
| ---------------------------------------------- | ---------------------------- | --------------------------------- | ------------------------------------------------------------------ |
| `/actionlint`                                  | `main`                       | `runActionlint`                   | function                                                           |
| `/benchmark`                                   | `agreement`                  | `judgeAgreement`                  | function                                                           |
| `/benchmark`                                   | `cpuUsage`                   | `getCpuUsage`                     | member of `PairedSide["instruments"]`                              |
| `/benchmark`                                   | `expectationOf`              | `getExpectation`                  | function                                                           |
| `/benchmark`                                   | `gc`                         | `collectGarbage`                  | member of `PairedSide["instruments"]`                              |
| `/benchmark`                                   | `groupName`                  | `formatGroupName`                 | function                                                           |
| `/benchmark`                                   | `heapUsed`                   | `getHeapUsed`                     | member of `PairedSide["instruments"]`                              |
| `/benchmark`                                   | `input`                      | `createInput`                     | member of `SuiteBenchmark`                                         |
| `/benchmark`                                   | `input`                      | `createInput`                     | member of `SuiteSide`                                              |
| `/benchmark`                                   | `now`                        | `getNow`                          | member of `PairedSide["instruments"]`                              |
| `/benchmark`                                   | `percentile`                 | `computePercentile`               | function                                                           |
| `/benchmark`                                   | `snapshotMemory`             | `captureMemory`                   | function                                                           |
| `/benchmark`                                   | `tierName`                   | `formatTierName`                  | function                                                           |
| `/benchmark`                                   | `timed`                      | `measureTimed`                    | function                                                           |
| `/checks/accessibility`                        | `accessibility`              | `ACCESSIBILITY_CHECK`             | constant                                                           |
| `/checks/adoption-mode`                        | `adoptionModeCheck`          | `createAdoptionModeCheck`         | function                                                           |
| `/checks/agent-skill`                          | `agentSkillCheck`            | `createAgentSkillCheck`           | function                                                           |
| `/checks/ambient-capabilities`                 | `ambientCapabilitiesCheck`   | `createAmbientCapabilitiesCheck`  | function                                                           |
| `/checks/api-contract`                         | `apiContractOptionsFrom`     | `readApiContractOptions`          | function                                                           |
| `/checks/api-contract`                         | `apiContract`                | `API_CONTRACT_CHECK`              | constant                                                           |
| `/checks/architecture`                         | `architecture`               | `createArchitectureCheck`         | function                                                           |
| `/checks/arethetypeswrong`                     | `arethetypeswrong`           | `ARETHETYPESWRONG_CHECK`          | constant                                                           |
| `/checks/benchmark-complexity`                 | `benchmarkComplexityCheck`   | `createBenchmarkComplexityCheck`  | function                                                           |
| `/checks/benchmark-coverage`                   | `benchmarkCoverageCheck`     | `createBenchmarkCoverageCheck`    | function                                                           |
| `/checks/benchmark-guides`                     | `benchmarkGuides`            | `createBenchmarkGuidesCheck`      | function                                                           |
| `/checks/branch-protection`                    | `branchProtection`           | `BRANCH_PROTECTION_CHECK`         | constant                                                           |
| `/checks/built-chunks`                         | `builtChunks`                | `createBuiltChunksCheck`          | function                                                           |
| `/checks/built-chunks`                         | `now`                        | `getNow`                          | option of `builtChunks` (renamed `createBuiltChunksCheck`)         |
| `/checks/built-chunks`                         | `upstreamProblems`           | `findUpstreamProblems`            | function                                                           |
| `/checks/bundled-dependencies`                 | `bundledDependenciesCheck`   | `createBundledDependenciesCheck`  | function                                                           |
| `/checks/bundled-dependencies`                 | `isPrivate`                  | `getIsPrivate`                    | function                                                           |
| `/checks/clean-checkout`                       | `cleanCheckoutCheck`         | `createCleanCheckoutCheck`        | function                                                           |
| `/checks/code-scanning`                        | `actionEntries`              | `listActionEntries`               | function                                                           |
| `/checks/code-scanning`                        | `codeScanning`               | `createCodeScanningCheck`         | function                                                           |
| `/checks/code-scanning`                        | `isDevPath`                  | `getIsDevPath`                    | function                                                           |
| `/checks/coderabbitai`                         | `coderabbitai`               | `createCodeRabbitCheck`           | function                                                           |
| `/checks/commits`                              | `commits`                    | `createCommitsCheck`              | function                                                           |
| `/checks/coverage`                             | `coverage`                   | `COVERAGE_CHECK`                  | constant                                                           |
| `/checks/crap`                                 | `crap`                       | `CRAP_CHECK`                      | constant                                                           |
| `/checks/crap`                                 | `skippedSources`             | `countSkippedSources`             | function                                                           |
| `/checks/cwe`                                  | `cweSuffix`                  | `formatCweSuffix`                 | function                                                           |
| `/checks/dead-code`                            | `deadCode`                   | `createDeadCodeCheck`             | function                                                           |
| `/checks/dist-no-urls`                         | `distNoUrlsCheck`            | `createDistNoUrlsCheck`           | function                                                           |
| `/checks/dist-no-urls`                         | `distinctUrls`               | `listDistinctUrls`                | function                                                           |
| `/checks/doc-comments`                         | `docCommentsCheck`           | `createDocCommentsCheck`          | function                                                           |
| `/checks/docs-fragments`                       | `docsFragments`              | `DOCS_FRAGMENTS_CHECK`            | constant                                                           |
| `/checks/docs-links`                           | `docsLinksCheck`             | `createDocsLinksCheck`            | function                                                           |
| `/checks/docs-links`                           | `docsLinks`                  | `DOCS_LINKS_CHECK`                | constant                                                           |
| `/checks/docs-markdown`                        | `docsMarkdown`               | `createDocsMarkdownCheck`         | function                                                           |
| `/checks/documented-imports`                   | `documentedImportsCheck`     | `createDocumentedImportsCheck`    | function                                                           |
| `/checks/duplication`                          | `duplication`                | `DUPLICATION_CHECK`               | constant                                                           |
| `/checks/engine-matrix`                        | `engineMatrixCheck`          | `createEngineMatrixCheck`         | function                                                           |
| `/checks/env-contract`                         | `envContractCheck`           | `createEnvContractCheck`          | function                                                           |
| `/checks/environment-exceptions`               | `degraded`                   | `judgeDegradation`                | function                                                           |
| `/checks/environment-exceptions`               | `environmentExceptionId`     | `deriveEnvironmentExceptionId`    | function                                                           |
| `/checks/environment-exceptions`               | `incompleteFields`           | `listIncompleteFields`            | function                                                           |
| `/checks/environment-exceptions`               | `withTimeLimit`              | `wrapWithTimeLimit`               | function                                                           |
| `/checks/exception-record`                     | `emptyV2Fields`              | `createEmptyV2Fields`             | function                                                           |
| `/checks/exception-record`                     | `isExpired`                  | `getIsExpired`                    | function                                                           |
| `/checks/exception-record`                     | `isLegacyIdOf`               | `getIsLegacyIdOf`                 | function                                                           |
| `/checks/exception-record`                     | `isLegacyRecord`             | `getIsLegacyRecord`               | function                                                           |
| `/checks/exception-record`                     | `isValidNonEmptyStringField` | `getIsValidNonEmptyStringField`   | function                                                           |
| `/checks/exception-record`                     | `recordFieldValue`           | `getRecordFieldValue`             | function                                                           |
| `/checks/generated-regions`                    | `generatedRegionsCheck`      | `createGeneratedRegionsCheck`     | function                                                           |
| `/checks/git-hooks`                            | `gitHooksCheck`              | `createGitHooksCheck`             | function                                                           |
| `/checks/git-hygiene`                          | `gitHygiene`                 | `GIT_HYGIENE_CHECK`               | constant                                                           |
| `/checks/github-actions`                       | `actionlintEnv`              | `buildActionlintEnv`              | function                                                           |
| `/checks/github-actions`                       | `githubActionsCheck`         | `createGithubActionsCheck`        | function                                                           |
| `/checks/github-actions`                       | `githubActions`              | `GITHUB_ACTIONS_CHECK`            | constant                                                           |
| `/checks/landing-page`                         | `landingPageCheck`           | `createLandingPageCheck`          | function                                                           |
| `/checks/licenses`                             | `licenses`                   | `createLicensesCheck`             | function                                                           |
| `/checks/managed-files`                        | `managedFileId`              | `deriveManagedFileId`             | function                                                           |
| `/checks/managed-files`                        | `managedFilesCheck`          | `createManagedFilesCheck`         | function                                                           |
| `/checks/mutation`                             | `fieldValue`                 | `getFieldValue`                   | function                                                           |
| `/checks/mutation`                             | `mutation`                   | `createMutationCheck`             | function                                                           |
| `/checks/naming`                               | `naming`                     | `createNamingCheck`               | function                                                           |
| `/checks/no-minify`                            | `noMinify`                   | `createNoMinifyCheck`             | function                                                           |
| `/checks/npm-script`                           | `npmScriptCheck`             | `createNpmScriptCheck`            | function                                                           |
| `/checks/optional`                             | `optionalChecks`             | `createOptionalChecks`            | function                                                           |
| `/checks/optional`                             | `withOptionalChecks`         | `addOptionalChecks`               | function                                                           |
| `/checks/packaging`                            | `packaging`                  | `PACKAGING_CHECK`                 | constant                                                           |
| `/checks/packed-consumer`                      | `packedConsumerCheck`        | `createPackedConsumerCheck`       | function                                                           |
| `/checks/parts`                                | `evidenceOfAll`              | `getAllEvidence`                  | function                                                           |
| `/checks/parts`                                | `evidenceOf`                 | `getEvidence`                     | function                                                           |
| `/checks/parts`                                | `policiesOfAll`              | `getAllPolicies`                  | function                                                           |
| `/checks/parts`                                | `policyOf`                   | `getPolicy`                       | function                                                           |
| `/checks/parts`                                | `withEvidence`               | `createCheckWithEvidence`         | function                                                           |
| `/checks/parts`                                | `withPolicy`                 | `createCheckWithPolicy`           | function                                                           |
| `/checks/pin-consistency`                      | `pinConsistency`             | `createPinConsistencyCheck`       | function                                                           |
| `/checks/presets`                              | `presetChecks`               | `selectPresetChecks`              | function                                                           |
| `/checks/presets`                              | `presetIds`                  | `listPresetIds`                   | function                                                           |
| `/checks/prompt-blocks`                        | `promptBlocksCheck`          | `createPromptBlocksCheck`         | function                                                           |
| `/checks/prose`                                | `proseCheck`                 | `createProseCheck`                | function                                                           |
| `/checks/quick-start`                          | `quickStartCheck`            | `createQuickStartCheck`           | function                                                           |
| `/checks/readme-structure`                     | `readmeStructureCheck`       | `createReadmeStructureCheck`      | function                                                           |
| `/checks/remediation`, `/checks/security-deps` | `realDay`                    | `getIsRealDay`                    | function                                                           |
| `/checks/remediation`, `/checks/security-deps` | `remediationDue`             | `computeRemediationDue`           | function                                                           |
| `/checks/scope`                                | `narrowedScope`              | `readNarrowedScope`               | function                                                           |
| `/checks/scorecard-workflow`                   | `scorecardWorkflowCheck`     | `createScorecardWorkflowCheck`    | function                                                           |
| `/checks/security-deps`                        | `now`                        | `getNow`                          | member of `SecurityDepsOptions`                                    |
| `/checks/security-deps`                        | `securityDeps`               | `createSecurityDepsCheck`         | function                                                           |
| `/checks/security-dev-deps`                    | `auditCauses`                | `findAuditCauses`                 | function                                                           |
| `/checks/security-dev-deps`                    | `devOnlyFindings`            | `listDevOnlyFindings`             | function                                                           |
| `/checks/security-dev-deps`                    | `now`                        | `getNow`                          | option of `securityDevDeps` (renamed `createSecurityDevDepsCheck`) |
| `/checks/security-dev-deps`                    | `securityDevDeps`            | `createSecurityDevDepsCheck`      | function                                                           |
| `/checks/security-kit`                         | `securityKitCheck`           | `createSecurityKitCheck`          | function                                                           |
| `/checks/security-kit`                         | `wiredTestFiles`             | `listWiredTestFiles`              | function                                                           |
| `/checks/security-secrets`                     | `securitySecrets`            | `createSecuritySecretsCheck`      | function                                                           |
| `/checks/security-socket`                      | `isAuthError`                | `getIsAuthError`                  | function                                                           |
| `/checks/security-socket`                      | `isPlainObject`              | `getIsPlainObject`                | function                                                           |
| `/checks/security-socket`                      | `isValidOptionalEnumField`   | `getIsValidOptionalEnumField`     | function                                                           |
| `/checks/security-socket`                      | `safeString`                 | `formatSafeString`                | function                                                           |
| `/checks/security-socket`                      | `securitySocket`             | `createSecuritySocketCheck`       | function                                                           |
| `/checks/shared`                               | `abnormalTermination`        | `describeAbnormalTermination`     | function                                                           |
| `/checks/shared`                               | `bundledConfig`              | `resolveBundledConfig`            | function                                                           |
| `/checks/shared`                               | `combinedOutput`             | `combineOutput`                   | function                                                           |
| `/checks/shared`                               | `consumerScripts`            | `readConsumerScripts`             | function                                                           |
| `/checks/shared`                               | `crashLine`                  | `formatCrashLine`                 | function                                                           |
| `/checks/shared`                               | `firstExisting`              | `findFirstExisting`               | function                                                           |
| `/checks/shared`                               | `hasScript`                  | `getHasScript`                    | function                                                           |
| `/checks/shared`                               | `packageRoot`                | `PACKAGE_ROOT`                    | constant                                                           |
| `/checks/shared`                               | `unparseableJson`            | `formatUnparseableJson`           | function                                                           |
| `/checks/shared`                               | `unparseableRationale`       | `formatUnparseableRationale`      | function                                                           |
| `/checks/shared`                               | `withErrorHeadline`          | `wrapWithErrorHeadline`           | function                                                           |
| `/checks/sibling-ranges`                       | `ageText`                    | `formatAge`                       | function                                                           |
| `/checks/sibling-ranges`                       | `now`                        | `getNow`                          | member of `SiblingRangesOptions`                                   |
| `/checks/sibling-ranges`                       | `siblingRangesCheck`         | `createSiblingRangesCheck`        | function                                                           |
| `/checks/socket-guidance`                      | `isCiEnvironment`            | `getIsCiEnvironment`              | function                                                           |
| `/checks/socket-guidance`                      | `socketGuidance`             | `formatSocketGuidance`            | function                                                           |
| `/checks/standard`                             | `standardChecks`             | `createStandardChecks`            | function                                                           |
| `/checks/suppressions`                         | `suppressions`               | `createSuppressionsCheck`         | function                                                           |
| `/checks/suppressions`                         | `whyUnacceptable`            | `explainUnacceptable`             | function                                                           |
| `/checks/surface-contract`                     | `surfaceContract`            | `createSurfaceContractCheck`      | function                                                           |
| `/checks/tests`                                | `skippedByFile`              | `countSkippedByFile`              | function                                                           |
| `/checks/tests`                                | `tests`                      | `createTestsCheck`                | function                                                           |
| `/checks/typedoc-config`                       | `typedocConfig`              | `createTypedocConfigCheck`        | function                                                           |
| `/checks/unverified`                           | `isReleaseRun`               | `getIsReleaseRun`                 | function                                                           |
| `/checks/unverified`                           | `unverified`                 | `createUnverifiedResult`          | function                                                           |
| `/checks/update-frames`                        | `updateFramesCheck`          | `createUpdateFramesCheck`         | function                                                           |
| `/config/typedoc-a11y-landmarks`               | `bannerText`                 | `formatBannerText`                | function                                                           |
| `/config/typedoc-markdown`                     | `options`                    | `OPTIONS`                         | default export (its local name)                                    |
| `/documentation-examples`                      | `documentationExamples`      | `listDocumentationExamples`       | function                                                           |
| `/eslint-typed`                                | `typedConfig`                | `createTypedConfig`               | function                                                           |
| `/prettier`                                    | `config`                     | `CONFIG`                          | default export (its local name)                                    |
| `/runtime/ci-jobs`                             | `ciJobsOptions`              | `readCiJobsOptions`               | function                                                           |
| `/runtime/ci-jobs`                             | `nodeLinesOn`                | `listNodeLines`                   | function                                                           |
| `/runtime/ci-jobs`                             | `nodeVersionsByJob`          | `listNodeVersionsByJob`           | function                                                           |
| `/runtime/display-path`                        | `absolutePathFrom`           | `resolveAbsolutePath`             | function                                                           |
| `/runtime/display-path`                        | `displayPath`                | `formatDisplayPath`               | function                                                           |
| `/runtime/generated-banner`                    | `evidenceDisclaimer`         | `formatEvidenceDisclaimer`        | member of `GeneratedBanner`                                        |
| `/runtime/generated-banner`                    | `evidenceProjectionNote`     | `formatEvidenceProjectionNote`    | member of `GeneratedBanner`                                        |
| `/runtime/generated-banner`                    | `generatedBanner`            | `formatGeneratedBanner`           | member of `GeneratedBanner`                                        |
| `/runtime/generated-banner`                    | `isGeneratedFile`            | `getIsGeneratedFile`              | member of `GeneratedBanner`                                        |
| `/runtime/glob`                                | `globToRegExp`               | `convertGlobToRegExp`             | function                                                           |
| `/runtime/glob`                                | `matchesAllowList`           | `getMatchesAllowList`             | function                                                           |
| `/runtime/no-node-fs`                          | `docsUrl`                    | `formatDocsUrl`                   | member of `NoNodeFsWording`                                        |
| `/runtime/resolve-tsconfig-paths`              | `pathMappingOptions`         | `readPathMappingOptions`          | function                                                           |
| `/runtime/resolve-tsconfig-paths`              | `typescriptPath`             | `formatTypescriptPath`            | function                                                           |
| `/runtime/typescript`                          | `ts`                         | `TYPESCRIPT_COMPILER`             | constant                                                           |
| `/security/vitest`                             | `kitTests`                   | `listKitTests`                    | function                                                           |
| `/security`                                    | `action`                     | `runAction`                       | member of `RaceOptions`                                            |
| `/security`                                    | `alphabetOf`                 | `listAlphabet`                    | function                                                           |
| `/security`                                    | `canonical`                  | `formatCanonical`                 | function                                                           |
| `/security`                                    | `changes`                    | `listChanges`                     | member of `PrototypeSnapshot`                                      |
| `/security`                                    | `cpuNow`                     | `getCpuNow`                       | function                                                           |
| `/security`                                    | `crc32`                      | `computeCrc32`                    | function                                                           |
| `/security`                                    | `declaredNames`              | `listDeclaredNames`               | function                                                           |
| `/security`                                    | `decoys`                     | `createDecoys`                    | member of `HostileCollaboratorOptions`                             |
| `/security`                                    | `defaultDocumentedFailure`   | `getIsDocumentedFailureByDefault` | function                                                           |
| `/security`                                    | `deserializeBytes`           | `decodeSerializedBytes`           | member of `SerializationOptions`                                   |
| `/security`                                    | `deserialize`                | `decodeSerialized`                | member of `SerializationOptions`                                   |
| `/security`                                    | `doubleRedeemCases`          | `listDoubleRedeemCases`           | function                                                           |
| `/security`                                    | `doubleSpendCases`           | `listDoubleSpendCases`            | function                                                           |
| `/security`                                    | `failedAttempt`              | `createFailedAttempt`             | member of `LockoutProbe`                                           |
| `/security`                                    | `fileConfinementCases`       | `listFileConfinementCases`        | function                                                           |
| `/security`                                    | `grammarCases`               | `listGrammarCases`                | function                                                           |
| `/security`                                    | `handler`                    | `handleRequest`                   | member of `HttpCasesOptions`                                       |
| `/security`                                    | `handler`                    | `handleRequest`                   | member of `WebhookCasesOptions`                                    |
| `/security`                                    | `healthy`                    | `createHealthyPort`               | member of `HostilePort`                                            |
| `/security`                                    | `hostileCollaboratorCases`   | `listHostileCollaboratorCases`    | function                                                           |
| `/security`                                    | `httpCases`                  | `listHttpCases`                   | function                                                           |
| `/security`                                    | `idempotencyKeyCases`        | `listIdempotencyKeyCases`         | function                                                           |
| `/security`                                    | `isDocumentedFailure`        | `getIsDocumentedFailure`          | member of `GrammarCasesOptions`                                    |
| `/security`                                    | `isDocumentedFailure`        | `getIsDocumentedFailure`          | member of `LibraryCasesOptions`                                    |
| `/security`                                    | `isDocumentedFailure`        | `getIsDocumentedFailure`          | member of `NameCasesOptions`                                       |
| `/security`                                    | `isRefusal`                  | `getIsRefusal`                    | member of `HostileCollaboratorOptions`                             |
| `/security`                                    | `isRefusal`                  | `getIsRefusal`                    | member of `LimitSpec`                                              |
| `/security`                                    | `isWindowsReservedName`      | `getIsWindowsReservedName`        | function                                                           |
| `/security`                                    | `jpegWithComment`            | `addJpegComment`                  | function                                                           |
| `/security`                                    | `jwtCases`                   | `listJwtCases`                    | function                                                           |
| `/security`                                    | `kitProblems`                | `listKitProblems`                 | function                                                           |
| `/security`                                    | `kitReport`                  | `createKitReport`                 | function                                                           |
| `/security`                                    | `leakedRun`                  | `findLeakedRun`                   | function                                                           |
| `/security`                                    | `legitimate`                 | `createLegitimateRequest`         | member of `LockoutProbe`                                           |
| `/security`                                    | `libraryCases`               | `listLibraryCases`                | function                                                           |
| `/security`                                    | `limitCases`                 | `listLimitCases`                  | function                                                           |
| `/security`                                    | `limitOverrunCases`          | `listLimitOverrunCases`           | function                                                           |
| `/security`                                    | `limitsIndexProblem`         | `findLimitsIndexProblem`          | function                                                           |
| `/security`                                    | `llmCases`                   | `listLlmCases`                    | function                                                           |
| `/security`                                    | `logs`                       | `readLogs`                        | member of `HostileSubject`                                         |
| `/security`                                    | `lookup`                     | `findValue`                       | member of `KeyedLookup`                                            |
| `/security`                                    | `nameCases`                  | `listNameCases`                   | function                                                           |
| `/security`                                    | `namesOf`                    | `listNames`                       | member of `GrammarCasesOptions`                                    |
| `/security`                                    | `neutralityProblem`          | `findNeutralityProblem`           | function                                                           |
| `/security`                                    | `now`                        | `getNow`                          | member of `JwtCasesOptions`                                        |
| `/security`                                    | `now`                        | `getNow`                          | member of `WebhookCasesOptions`                                    |
| `/security`                                    | `observableText`             | `formatObservableText`            | function                                                           |
| `/security`                                    | `otherResponses`             | `listOtherResponses`              | member of `UploadCasesOptions`                                     |
| `/security`                                    | `outbound`                   | `listOutboundUrls`                | member of `HttpCasesOptions`                                       |
| `/security`                                    | `parserDisagreement`         | `findParserDisagreement`          | function                                                           |
| `/security`                                    | `patternCases`               | `listPatternCases`                | function                                                           |
| `/security`                                    | `pixelBomb`                  | `createPixelBomb`                 | function                                                           |
| `/security`                                    | `placeholder`                | `formatPlaceholder`               | member of `TenantIsolationOptions`                                 |
| `/security`                                    | `pngOfSize`                  | `createPng`                       | function                                                           |
| `/security`                                    | `pollutionCases`             | `listPollutionCases`              | function                                                           |
| `/security`                                    | `postgresRoleFacts`          | `readPostgresRoleFacts`           | function                                                           |
| `/security`                                    | `raceCases`                  | `listRaceCases`                   | function                                                           |
| `/security`                                    | `remoteReferences`           | `listRemoteReferences`            | function                                                           |
| `/security`                                    | `roleFacts`                  | `readRoleFacts`                   | member of `TenantSession`                                          |
| `/security`                                    | `safe`                       | `getIsSafe`                       | member of `SinkSpec`                                               |
| `/security`                                    | `secretForms`                | `listSecretForms`                 | function                                                           |
| `/security`                                    | `secretWord`                 | `findSecretWord`                  | function                                                           |
| `/security`                                    | `skipReasonProblem`          | `findSkipReasonProblem`           | function                                                           |
| `/security`                                    | `snapshotPrototypes`         | `capturePrototypes`               | function                                                           |
| `/security`                                    | `storeRoundTripCases`        | `listStoreRoundTripCases`         | function                                                           |
| `/security`                                    | `stored`                     | `countStored`                     | member of `UploadCasesOptions`                                     |
| `/security`                                    | `svgDanger`                  | `listSvgDangers`                  | function                                                           |
| `/security`                                    | `tenantIsolationCases`       | `listTenantIsolationCases`        | function                                                           |
| `/security`                                    | `timingCompareScan`          | `scanTimingCompares`              | function                                                           |
| `/security`                                    | `timingProbe`                | `probeTiming`                     | function                                                           |
| `/security`                                    | `toctouCases`                | `listToctouCases`                 | function                                                           |
| `/security`                                    | `unicodeText`                | `formatUnicodeText`               | function                                                           |
| `/security`                                    | `uploadCases`                | `listUploadCases`                 | function                                                           |
| `/security`                                    | `urlCheck`                   | `checkUrl`                        | member of `LibraryCasesOptions`                                    |
| `/security`                                    | `webhookCases`               | `listWebhookCases`                | function                                                           |
| `/security`                                    | `xmlDeserializationCases`    | `listXmlDeserializationCases`     | function                                                           |
| `/security`                                    | `yaml`                       | `parseYaml`                       | member of `SerializationOptions`                                   |
| `/security`                                    | `zipBomb`                    | `createZipBomb`                   | function                                                           |

#### Functions that take one options object

A function that took more than three parameters takes one object instead. Pass each argument under the key the
table gives it. You can leave out a key that you passed as `undefined`. A JavaScript caller that passes the
arguments in order gets a `TypeError` that gives the new call form. "Import from" is a subpath of
`@maverickcer/internal-package-contract`, or, for a managed copy, the file `sync` writes into your package.

| Import from                          | Function             | Options type                | Old parameters, in order → option keys                                                                    |
| ------------------------------------ | -------------------- | --------------------------- | --------------------------------------------------------------------------------------------------------- |
| `test/_ipc/ci-jobs.ts`               | `auditNodeLines`     | `AuditNodeLinesOptions`     | `workflow`, `manifest`, `options`, `on` → `workflow`, `manifest`, `options`, `on`                         |
| `src/_ipc/resolve-tsconfig-paths.ts` | `loadTsconfigPaths`  | `LoadTsconfigPathsOptions`  | `product`, `root`, `tsconfigOption`, `fs` → `product`, `root`, `tsconfig`, `fs`                           |
| `src/_ipc/resolve-tsconfig-paths.ts` | `resolveAliasImport` | `ResolveAliasImportOptions` | `specifier`, `importingFile`, `resolution`, `cache` → `specifier`, `importingFile`, `resolution`, `cache` |

### The typed ESLint tier is on in new packages

The template's `eslint.config.js` adds the type-checked tier after the baseline:

```js
import { createTypedConfig } from "@maverickcer/internal-package-contract/eslint-typed"
// ...
  ...createTypedConfig({ tsconfigRootDir: import.meta.dirname }),
```

It turns on `@typescript-eslint/no-floating-promises`, `no-misused-promises` and `await-thenable`, each an error, for
`src/`, `test/` and `examples/`. They read the package's own tsconfig through `projectService`.

_By hand_, in an existing package: `eslint.config.js` is the package's own file, so `upgrade` does not change it.
`upgrade` prints the two lines to add when the config does not use the tier yet. Add them, then fix what
`npm run lint` reports: each hit is a promise that is never awaited or handled, or an async function passed where
a void callback is expected.

To stay on the plain baseline, leave the line out. You lose those three rules.

### The release workflow asks for more

`release-npm-changesets.yml` changed what it needs and what it refuses:

- The caller, `.github/workflows/release.yml`, must grant `attestations: write` next to `id-token: write`. Without it
  GitHub does not start the run. `upgrade` writes it.
- `upgrade` replaces that file with the standard's, so a `with:` block you added is dropped. Read its diff and put
  the block back, for example `roll-floating-major-tag: false`.
- A release stops when a MaverickCER dependency range does not admit that package's latest release, or when the
  registry does not answer (`SiblingRanges`). Widen the range, or run the release again.
- Version 1.0.0 or later stops until the caller passes `owner-approves-major-1: true`.

### The checks take the environment

`createStandardChecks`, `createMutationCheck` and `createSecuritySocketCheck` read the environment only from their argument, and the
argument is required. A `repo-contract.config.ts` that calls them passes its own:

```ts
const checks = createStandardChecks(process.env)
```

A call with no argument is a type error, so no check runs without its CI settings by accident. `upgrade` does not
edit the config; TypeScript names each call to change.

### actionlint is verified before it runs

`GithubActions` runs actionlint 1.7.12 from its GitHub release, checked against the release's SHA-256 before it is
unpacked and before every run. The `github-actionlint` wrapper it replaces ran the binary it downloaded unchecked.

- Remove the `adm-zip` entry that `init` added under `overrides` in `package.json`: only that wrapper needed it.
- Delete `~/.github-actionlint`, the wrapper's cache. The verified binary lives in
  `node_modules/.cache/internal-package-contract/actionlint`.
- A config that builds the check itself passes the environment, as the other checks do. The download honors
  `HTTPS_PROXY` and `NO_PROXY` from it.

```ts
import { createGithubActionsCheck } from "@maverickcer/internal-package-contract/checks/github-actions"

const checks = { GithubActions: createGithubActionsCheck(process.env) }
```

### The benchmark guides carry the managed marker

`benchmarks/WRITING-BENCHMARKS.md` and `benchmarks/READING-BENCHMARKS.md` start with the line every managed
document starts with, naming the guide's source in the standard. `BenchmarkGuides` fails on a copy without it.

- Run `npx internal-package-contract sync-benchmark-guides`, or `npx internal-package-contract sync --apply`, and
  commit both guides.

### The API report loads the package's TypeDoc plugins

`typedoc.markdown.json` keeps every plugin `typedoc.json` loads, except the two that work only on HTML pages (`typedoc-a11y-landmarks` and `typedoc-a11y-search-label`), and adds `typedoc-plugin-markdown`. The report gains what those plugins add, such as the notice line at the end of each
`@legalConsiderations` block, and the managed `typedoc.markdown.json` passes `TypeDocConfig`.

- Run `npm run docs:api:report` and commit `docs/api-report/`.

### Licenses runs without licensee

`Licenses` judges dependency licenses itself, by licensee 13's rules, and this package does not install licensee. A
`.licensee.json` means what it meant. The check reads `package-lock.json`, so it needs a v2 or v3 lockfile.

- If a script of the package runs `licensee` itself, add `licensee` to its own `devDependencies`, or remove the
  script: `npx internal-package-contract --checks Licenses` gives the same verdicts.

### A `plugin` or `blockTags` list in typedoc.json keeps the bundled entries

TypeDoc replaces a list it inherits through `extends`; it never merges two lists. The bundled configuration sets two:
`plugin` and `blockTags`. A `typedoc.json` that sets its own `plugin` drops the standard's plugins, and its API
site loses the accessible search box, the landmarks and the notice after each `@legalConsiderations` block. One that
sets its own `blockTags` drops the standard's `@error`, `@legalConsiderations` and `@tradeoffs`, and TypeDoc leaves
those blocks out. `TypeDocConfig` fails on either list and names each entry it leaves out. TypeDoc has no option
that appends to an inherited list.

- If the package adds no plugin of its own, delete `plugin` from `typedoc.json`: the list from `extends` applies.
- Otherwise, make the list start with the bundled four, then add the package's own:

  ```json
  {
    "extends": ["@maverickcer/internal-package-contract/config/typedoc"],
    "plugin": [
      "@maverickcer/internal-package-contract/config/typedoc-minimatch",
      "@maverickcer/internal-package-contract/config/typedoc-a11y-search-label",
      "@maverickcer/internal-package-contract/config/typedoc-a11y-landmarks",
      "@maverickcer/internal-package-contract/config/typedoc-legal-notice",
      "./scripts/your-plugin.mjs"
    ]
  }
  ```

- If the package adds no block tag of its own, delete `blockTags` from `typedoc.json`. Otherwise copy the bundled
  list from `node_modules/@maverickcer/internal-package-contract/config/typedoc.json` and add the package's tags
  to the end of it.
- Write each bundled entry with the scoped name `@maverickcer/internal-package-contract/...`; the bare
  `internal-package-contract/...` name does not resolve from an npm install.
- Run `npx internal-package-contract sync --apply`. It rewrites a `typedoc.markdown.json` the standard manages, so the
  API report extends `typedoc.json` and `@maverickcer/internal-package-contract/config/typedoc-markdown`, which keeps
  every plugin `typedoc.json` loads but the two HTML-only ones and adds the Markdown one. `TypeDocConfig` judges `typedoc.markdown.json` the same
  way: a `plugin` list of its own that leaves out a bundled plugin fails, so delete that list.
- Then run `npx internal-package-contract --checks TypeDocConfig`.

### The contract runs on Windows too

`init` writes `.github/workflows/contract.yml` once, so `sync` never adds a job to it. The template's has a `windows`
job: `npm run contract` on `windows-latest`, without `Mutation`, `Accessibility` and `SecuritySocket`.

- Copy the `windows:` job from `template/contract.yml` in the installed package into your `contract.yml`, and add
  `windows` to the `needs` of its `required` job.
- Or, if the package cannot support Windows, leave the job out and say so in SUPPORT.md.

### `EngineMatrix` needs the exact floor, which the new `node-floor` job runs

`EngineMatrix` reads the exact minimum from `engines.node`: `>=22.12.0` needs Node.js 22.12.0. A `node-version: 22.x`
sets up the newest 22, so it does not count, and the old template's `node-floor` job fails the check. A range with
no lower bound fails as unreadable.

- Replace the `node-floor:` job in `.github/workflows/contract.yml` with the one in `template/contract.yml` from the
  installed package. Keep `node-floor` in the `needs` of the `required` job. `init` writes contract.yml once, so `sync`
  does not do this.
- Write `scripts/smoke-floor.mjs`. The job runs `node scripts/smoke-floor.mjs <consumer>` from the checkout on the floor,
  after installing the packed package into `<consumer>`. Load the package only through `<consumer>/node_modules` and
  call what a user's first lines would. `template/package/scripts/smoke-floor.mjs` is a starting point. Without it,
  the job fails and names the file.
- If the package needs a peer installed beside it, list it in package.json
  `"internal-package-contract": { "nodeFloor": { "consumerDependencies": ["react"] } }`. It is installed at its
  package-lock.json version. An export that cannot load on the floor for a reason outside the package goes in
  `"skipExports": [{ "export": "./eslint-plugin", "reason": "..." }]`. The job prints each one.
- Run `npx internal-package-contract --checks EngineMatrix` to confirm.

### A `tsdoc.json` beside the tsconfig fails `TypeDocConfig`

TypeDoc replaces the bundled `blockTags` with a `tsdoc.json`'s tags and warns that it did, so a build that treats
warnings as errors cannot pass.

- Delete `tsdoc.json`. The bundled list already holds `@error`, `@legalConsiderations` and `@tradeoffs`.
- If `TypeDocConfig` names a tag the bundled list lacks, give `typedoc.json` a `blockTags` list that keeps every
  bundled tag and adds it.

### The API site and report leave out exports tagged `@internal`

The bundled TypeDoc configuration sets `excludeInternal: true`, as the Markdown report does, so the API site and
report match the types a build with `stripInternal` publishes. `TypeDocConfig` fails when the effective
`excludeInternal` is false or unset, when a `modifierTags` list leaves out `@internal`, when a package.json script
passes `--excludeInternal false`, and when a page of the committed `docs/api-report/` carries TypeDoc's
`**Internal**` flag.

- Remove any `"excludeInternal": false` and any `--excludeInternal false`.
- Keep `"@internal"` in a `modifierTags` list of your own.
- Run the API report again (`npm run docs:api:report`) and commit it: its pages for exports tagged `@internal` go.

### Stryker is pinned to one release

The standard depends on `@stryker-mutator/api`, `core`, `instrumenter` and `vitest-runner` at exactly `10.2.0`, so
every package mutates with the runner the standard was tested with. 10.2.0 adds the `BitwiseOperator` mutator, so a
package's mutant count can rise.

- After the update, `npm ls @stryker-mutator/core @stryker-mutator/vitest-runner` shows `10.2.0`. Name that version
  in the mutation evidence of a run made with it.

### An older lock keeps the advisory copies

A `package-lock.json` written before the overrides SECURITY.md gives ("Advisories in development tools") names the
old copies, and `npm install` keeps them. Run `npm install`, then `npm update`, and read the diff of `package-lock.json`
before committing it: `npm update` moves every dependency to the newest release its range allows.

### `Accessibility` fetches Chrome when none is installed

With no Chrome or Chromium on the machine and neither `PUPPETEER_EXECUTABLE_PATH` nor `CHROME_PATH` set,
`Accessibility` downloads the Chrome for Testing build puppeteer-core pins into
`node_modules/.cache/internal-package-contract/chrome`, about 200 MB once per platform. The archive must match the
SHA-256 this package recorded when it pinned the build, or it is deleted unread; on macOS the app's code signature
must verify too. Set `IPC_CHROME_FETCH=0` to turn the download off: the check then degrades as
`Accessibility:no-chrome`.

### `GithubActions` needs shellcheck

actionlint lints the shell in each workflow's `run:` steps with shellcheck, and with no shellcheck on `PATH` it skips
that lint and reports nothing. `GithubActions` finds shellcheck itself, hands actionlint its path, and fails when there
is none, naming an install command:

- macOS: `brew install shellcheck`. Debian or Ubuntu: `sudo apt install shellcheck`. Fedora: `dnf install ShellCheck`.
  Windows: `winget install --id koalaman.shellcheck`. GitHub's Ubuntu runner image ships it.
- A shellcheck outside `PATH`: name its path, relative to the package root, in `package.json`:

```json
{ "internal-package-contract": { "githubActions": { "shellcheck": "tools/shellcheck" } } }
```

- To run without shell lint, set `"shellcheck": "skip"`. The run prints that shell lint was skipped, and the check
  result says "shell lint skipped by opt-out". The template never sets it.

In `.github/workflows/contract.yml`, add `GithubActions` to the `windows` job's `--skip` list
(`--skip Mutation,Accessibility,SecuritySocket,GithubActions`): GitHub's Windows image has no shellcheck, and the
Linux `contract` job runs `GithubActions` with the shellcheck its image ships.

Expect shellcheck's findings in `run:` steps the first time it runs, such as SC2086 (an unquoted variable). Fix each
one in the workflow. `SHELLCHECK_OPTS` and `XDG_CONFIG_HOME` reach shellcheck when the config passes the environment.

### `SourceRules` checks `src/` whatever your ESLint config says

The new check runs the rules for a library's source: no network connection, no MD5 or SHA-1, no dropped promise, and no
plain mistake such as a `switch` that misses a case. Run `npx internal-package-contract --checks SourceRules` and fix each
finding. Where the code is right, such as an HTTP adapter or a protocol that requires SHA-1, say why in a comment:

```ts
/* eslint-disable ipc/no-network -- this module is the HTTP adapter; a caller chooses it. */
```

A block of your ESLint config that turned one of these rules off for a file has no effect. Replace it with the comment.

### `BehaviorChanges` asks what a changed test means

A branch that changes or removes what an existing test expects needs a line in one of its changesets:
`Behavior change: <what a user sees now>`, with a breaking bump, or `Behavior unchanged: <why the tests changed>`. The
check compares with the base branch, so a CI checkout needs `fetch-depth: 0`; without it the check fails there (`BehaviorChanges:no-base`).

### `SecuritySecrets` keeps the bundled rules

Your own `.secretlintrc.*` adds to the bundled rules. A config without `@secretlint/secretlint-rule-preset-recommend`,
or with `disabled` or `allowMessageIds` on one of its rules, fails. List the exact value to allow in the rule's `allows`
option instead. The token formats the preset does not know come from `@secretlint/secretlint-rule-pattern`; allow a test
value there the same way:

```json
{ "id": "@secretlint/secretlint-rule-pattern", "options": { "allows": ["/^whsec_test_[a-z]+$/"] } }
```

The check also reads the files npm would publish, so a secret a build writes into `dist/` fails it.

### Checks that read nothing fail

`Prose`, `DocumentedImports`, `Suppressions`, `Architecture` and `Duplication` fail when their scan read 0 files or
modules, since a scan of nothing checks nothing. In a new repository, `git add` the package's files before the first
run (`Prose` and `DocumentedImports` read the files git tracks). `Architecture` and `Duplication` read `src/`.

### `BenchmarkCoverage` fails on a suite that cannot be loaded

Every `benchmarks/<name>/suite.mjs` is loaded, in a package with or without an API. One that throws while loading,
such as one `defineSuite` refuses, fails the check with the error. Its committed `results.json` does not stand in
for it.

- Find them: `npx internal-package-contract --checks BenchmarkCoverage` lists each suite with the error.
- Fix each one: make the suite load. For a `defineSuite` problem, the error names the field and what to change, such
  as a sentence over 25 words.

### `npm run benchmark` exits 1 when a benchmark case failed

A case whose setup or run throws fails the run: each failed case is named on stderr and no results are written.
Before, it was recorded as `status: "failed"` and the run exited 0.

- Fix the case, or pass `--allow-failed` to write partial results. They are then marked `metadata.allowFailed: true`.

### `DocsLinks` fails on a dead `#` link in the built site

On the HTML site under `docs/`, a link's `#fragment` must name an element of the page it points at. GitHub and TypeDoc
make heading ids differently: TypeDoc gives a heading that is all code span the id `_` (then `_-1`), and treats `&`
and `--` differently from GitHub. So a link written against GitHub's rendering can be dead on the site. Links to other
sites, and the README's links, are not read for fragments.

- Find them: build the docs, then run `npx internal-package-contract --checks DocsLinks`. Each dead link is listed
  with the page it is on.
- Fix each one: point the link at the id the page has, or make the heading plain text, which both sites turn into the
  same id.

### `DocsLinks` checks links to your own repository against the tree

A link to the package's own GitHub repository (package.json `repository`) or its Pages site is checked against the
local tree instead of being requested: a `blob` or `raw` link must name a file git tracks, letter case exact; a `tree`
link a folder; a `#L<n>` anchor a line the file has; a Pages link a page under `docs/`. A link to a file renamed or
never committed fails, where a request passed while the old file stayed on the default branch, and a private
repository or a first release passes on links that are right. A link to the releases, a badge, the repository root,
or a Pages file git ignores and the built site lacks (badge data CI writes after the check) is requested; when it
does not answer, the result is "not verified" (code `own-repository`), which fails only a release run.

- Find them: run `npx internal-package-contract --checks DocsLinks`. Each broken link is listed with what to do.
- Fix each one: point the link at a file or folder git tracks, or commit the file it names.

### `TypeDocConfig` reads the Markdown git lists, and the report leaves out the guides

`TypeDocConfig` takes the guides it asks a `projectDocuments` glob for from the files git tracks or would track, so a
file git ignores, or a local `TODO.md` or `BACKLOG.md`, is never asked for. It fails when a glob covers such a file:
TypeDoc expands the globs on disk and publishes whatever is there, so the API site would depend on the order commands
ran. Move the file out of the folder the glob covers (a generated report belongs outside `docs/`), or list the files
to publish in place of the glob.

The Markdown API report (`typedoc.markdown.json`) leaves out the project documents: it diffs the API surface, and a
guide edit would otherwise change it. Delete `docs/api-report/documents/` if a 0.22.0 interim wrote it.

### Generated headings are plain text

The skill's `references/api.md` heads each entry point with its import name as plain text, the benchmark report heads
each function with its name as plain text, and the managed `benchmarks/WRITING-BENCHMARKS.md` drops the code spans
from its headings. Plain text gets the same heading id on GitHub and on the TypeDoc site. Regenerating the skill and
the benchmark report, and running `sync`, shows that diff in those files; commit it.

### The `version` script runs `release-files`

`internal-package-contract release-files` writes every file that carries the version: the API and surface baselines,
the generated regions, `documentation.json`, `CITATION.cff`, `llms.txt`, the skill and the landing page. A `version`
script that ran `update-baseline` alone left the others at the old version.

- Replace the `version` script in package.json with the template's:
  `changeset version && npm install --package-lock-only --ignore-scripts && npm run build && internal-package-contract release-files`.
  Keep any step of your own (an SBOM, golden examples) before `internal-package-contract release-files`.
- In a release run (`IPC_RELEASE=1`), a package with `docs/skill.json` fails until it runs `add check AgentSkill`.

### Checks run through a linked install

In a package that reaches this one through a symlink (an npm workspace, `npm link`, a `file:` dependency or pnpm's
layout), some scripts did nothing and exited 0. Each compared the path node was started with, as typed, against its
own real path, and the symlink made them differ. These checks ran such a script: `Licenses`, `DocumentedImports`,
`BenchmarkGuides`, `SecuritySecrets`, `Prose`, `CodeRabbit`, `SurfaceContract`, `ApiContract` and `GithubActions`
(through actionlint), and so did the `internal-package-contract update-baseline` command. Every script compares real
paths, so in a linked install they run. Expect the findings they report in a plain install, and fix them as usual. A
plain install from the registry was not affected.

### Installing from npm

A package can install the standard from npm: `npm install --save-dev @maverickcer/internal-package-contract`. The
workflows that call the standard's reusable workflows stay pinned to the commit of the release's tag. `upgrade` and
`sync` read that commit with `git ls-remote`, so git must reach github.com. A GitHub tag dependency works as before.

### `/logs` exports verb-first names

`@maverickcer/internal-package-contract/logs` exports repo-contract's three log functions under verb-first names. The
two constants and the types keep their names.

| Import                             | Replace with               |
| ---------------------------------- | -------------------------- |
| `onEvidenceSaveToRepoContractLogs` | `createEvidenceLogHandler` |
| `onVerdictPrependRepoContractLogs` | `createVerdictLogHandler`  |
| `repoContractLogs`                 | `createRepoContractLogs`   |

_By hand_: rename the imports from `@maverickcer/internal-package-contract/logs`. An import from
`repo-contract/helpers` keeps repo-contract's names.
