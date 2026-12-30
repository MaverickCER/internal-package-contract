// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The sixteen questions a change is graded on, once, so the review checklist and the contract ask the same ones.
//
// Each dimension has a question, the checks of the standard that answer it, and what only a reviewer can judge. The
// pairing of dimension to check is a judgement: a check is listed where its failure bears on the question. A test
// (test/review-checklist.test.ts) fails when a listed check does not exist, so the list cannot drift from
// `checks/standard.ts` or the optional checks. `generate` writes the checklist into the `review-checklist` region of
// CODE_REVIEW.md from this table.

/**
 * @typedef {object} Dimension
 * @property {string} id - the dimension's stable name.
 * @property {string} title
 * @property {string} question - what the reviewer asks, in one sentence.
 * @property {readonly string[]} checks - the contract checks whose failure bears on it; none when no check answers it.
 * @property {string} judge - what the reviewer still has to read, which no check decides.
 */

/** @type {readonly Dimension[]} */
export const RUBRIC = Object.freeze([
  {
    id: "completeness",
    title: "Completeness",
    question: "Does the change do everything it set out to do?",
    checks: ["PromptBlocks", "GeneratedRegions"],
    judge: "Read the task against the diff, line by line. No stub, TODO or skipped branch remains.",
  },
  {
    id: "correctness",
    title: "Correctness",
    question: "Does the code do what it should?",
    checks: ["Tests", "Typecheck", "Lint", "CleanCheckout"],
    judge: "Each changed behavior has a test that fails without the change.",
  },
  {
    id: "test-depth",
    title: "Test depth",
    question: "Do the tests cover the cases that break things?",
    checks: ["Coverage", "Crap"],
    judge:
      "Empty, huge, unicode, concurrent and timed-out inputs, and every error path, are tested.",
  },
  {
    id: "mutation",
    title: "Mutation",
    question: "Would the tests notice if the code changed?",
    checks: ["Mutation"],
    judge: "Each surviving mutant has a recorded reason, not a shrug.",
  },
  {
    id: "security",
    title: "Security",
    question: "Does nothing exploitable ship?",
    checks: [
      "SecuritySecrets",
      "SecurityDeps",
      "SecurityDevDeps",
      "SecuritySocket",
      "CodeScanning",
      "GithubActions",
      "Suppressions",
    ],
    judge:
      "Read every new trust boundary: input validated, least privilege, no secret in a log or error.",
  },
  {
    id: "adversarial",
    title: "Adversarial",
    question: "Does it hold up when attacked?",
    checks: [],
    judge:
      "Look for an abuse test per hostile input: malformed, oversized, path traversal, symlinks, slow patterns.",
  },
  {
    id: "privacy",
    title: "Privacy",
    question: "Is personal data handled on purpose?",
    checks: [],
    judge: "Trace each personal field the change touches, and each log call it adds.",
  },
  {
    id: "accessibility",
    title: "Accessibility",
    question: "Can everyone use it?",
    checks: ["Accessibility"],
    judge:
      "Command-line output does not rely on colour alone; keyboard order works in any interface.",
  },
  {
    id: "performance",
    title: "Performance",
    question: "Does it stay fast and small?",
    checks: ["Size", "BenchmarkComplexity", "BenchmarkCoverage"],
    judge: "No new quadratic work, blocking I/O on a hot path or unbounded memory.",
  },
  {
    id: "reliability",
    title: "Reliability",
    question: "Does it fail safely and visibly?",
    checks: ["Tests"],
    judge: "Each failure has a defined outcome and a message that says what to do next.",
  },
  {
    id: "compatibility",
    title: "Compatibility",
    question: "Does nobody downstream break by surprise?",
    checks: [
      "ApiContract",
      "SurfaceContract",
      "BehaviorChanges",
      "EngineMatrix",
      "TypeResolution",
      "Packaging",
      "PackedConsumer",
    ],
    judge:
      "A break carries the right bump in its changeset and a migration note. A removal follows a deprecation.",
  },
  {
    id: "maintainability",
    title: "Maintainability",
    question: "Can the next person change it safely?",
    checks: ["Architecture", "DeadCode", "Duplication", "Suppressions"],
    judge: "One responsibility per unit, and names that say what things are.",
  },
  {
    id: "claims",
    title: "Claims",
    question: "Is every sentence true?",
    checks: ["DocComments", "DocsFragments", "DocsLinks", "GeneratedRegions", "ReadmeStructure"],
    judge:
      "Each new claim in docs, help text or the changelog names the test or check that fails if it stops being true.",
  },
  {
    id: "writing",
    title: "Writing",
    question: "Do the words follow the house style?",
    checks: ["Prose", "DocsMarkdown"],
    judge: "Point first, one idea per sentence, specifics over adjectives.",
  },
  {
    id: "experience",
    title: "Experience",
    question: "Does a developer or an agent succeed on the first try?",
    checks: ["PackedConsumer", "QuickStart"],
    judge: "Run the quick start from an empty directory. Each error says what to do next.",
  },
  {
    id: "delivery",
    title: "Delivery",
    question: "Is it ready to ship?",
    checks: ["Build", "Commits", "GitHygiene", "ManagedFiles", "BranchProtection"],
    judge:
      "The changeset is present and right, the change can be reverted, and no unrelated file is in it.",
  },
])

/**
 * The review checklist, as the `review-checklist` region holds it.
 * @returns {{ problems: string[], markdown: string }} the region's body; it has no source that can be wrong.
 */
export function reviewChecklistRegion() {
  const lines = RUBRIC.map(({ title, question, checks, judge }) => {
    const gate =
      checks.length === 0
        ? "No check answers this."
        : `The contract runs ${checks.map((name) => `\`${name}\``).join(", ")}.`
    return `- **${title}**: ${question} ${gate} You judge: ${judge}`
  })
  return { problems: [], markdown: lines.join("\n") }
}
