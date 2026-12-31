# Code review

A review answers one question: is this change correct, safe and maintainable enough to ship?
`npm run contract` has already checked formatting, types, tests, coverage, mutation score, packaging,
dependency advisories, secrets and code-scanning alerts. A reviewer spends their attention on what a
tool cannot judge. Socket scores the version already published, so a new dependency is first scored
after it ships.

## Checklist

Each question below has the checks that answer part of it, and what only you can judge.

<!-- ipc:begin review-checklist -->

- **Completeness**: Does the change do everything it set out to do? The contract runs `PromptBlocks`, `GeneratedRegions`. You judge: Read the task against the diff, line by line. No stub, TODO or skipped branch remains.
- **Correctness**: Does the code do what it should? The contract runs `Tests`, `Typecheck`, `Lint`, `CleanCheckout`. You judge: Each changed behavior has a test that fails without the change.
- **Test depth**: Do the tests cover the cases that break things? The contract runs `Coverage`, `Crap`. You judge: Empty, huge, unicode, concurrent and timed-out inputs, and every error path, are tested.
- **Mutation**: Would the tests notice if the code changed? The contract runs `Mutation`. You judge: Each surviving mutant has a recorded reason, not a shrug.
- **Security**: Does nothing exploitable ship? The contract runs `SecuritySecrets`, `SecurityDeps`, `SecurityDevDeps`, `SecuritySocket`, `CodeScanning`, `GithubActions`, `Suppressions`. You judge: Read every new trust boundary: input validated, least privilege, no secret in a log or error.
- **Adversarial**: Does it hold up when attacked? No check answers this. You judge: Look for an abuse test per hostile input: malformed, oversized, path traversal, symlinks, slow patterns.
- **Privacy**: Is personal data handled on purpose? No check answers this. You judge: Trace each personal field the change touches, and each log call it adds.
- **Accessibility**: Can everyone use it? The contract runs `Accessibility`. You judge: Command-line output does not rely on colour alone; keyboard order works in any interface.
- **Performance**: Does it stay fast and small? The contract runs `Size`, `BenchmarkComplexity`, `BenchmarkCoverage`. You judge: No new quadratic work, blocking I/O on a hot path or unbounded memory.
- **Reliability**: Does it fail safely and visibly? The contract runs `Tests`. You judge: Each failure has a defined outcome and a message that says what to do next.
- **Compatibility**: Does nobody downstream break by surprise? The contract runs `ApiContract`, `SurfaceContract`, `BehaviorChanges`, `EngineMatrix`, `TypeResolution`, `Packaging`, `PackedConsumer`. You judge: A break carries the right bump in its changeset and a migration note. A removal follows a deprecation.
- **Maintainability**: Can the next person change it safely? The contract runs `Architecture`, `DeadCode`, `Duplication`, `Suppressions`. You judge: One responsibility per unit, and names that say what things are.
- **Claims**: Is every sentence true? The contract runs `DocComments`, `DocsFragments`, `DocsLinks`, `GeneratedRegions`, `ReadmeStructure`. You judge: Each new claim in docs, help text or the changelog names the test or check that fails if it stops being true.
- **Writing**: Do the words follow the house style? The contract runs `Prose`, `DocsMarkdown`. You judge: Point first, one idea per sentence, specifics over adjectives.
- **Experience**: Does a developer or an agent succeed on the first try? The contract runs `PackedConsumer`, `QuickStart`. You judge: Run the quick start from an empty directory. Each error says what to do next.
- **Delivery**: Is it ready to ship? The contract runs `Build`, `Commits`, `GitHygiene`, `ManagedFiles`, `BranchProtection`. You judge: The changeset is present and right, the change can be reverted, and no unrelated file is in it.

<!-- ipc:end review-checklist -->

- **Exceptions**: every waiver in `.repo-contract/exceptions/` needs a specific, honest reason.

<!-- ipc:prompt: add package-specific review points. -->
