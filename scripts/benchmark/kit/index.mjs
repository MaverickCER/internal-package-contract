// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Public entry of the shared benchmark kit: `import { defineSuite, ... } from "@maverickcer/internal-package-contract/benchmark"`.
// Everything a suite file or a package's own benchmark script needs is re-exported here, so no file under
// kit/ is imported by path.
export {
  COMPLEXITY_NOTATION,
  MAX_SENTENCE_WORDS,
  SuiteDefinitionError,
  defineSuite,
  getExpectation,
  getLongSentence,
  formatGroupName,
  parseGroup,
} from "./define.mjs"
export { QUICK_TIERS, STANDARD_TIERS, formatTierName, validateTiers } from "./tiers.mjs"
export {
  computeDurationStats,
  computePairedStats,
  computePercentile,
  sample,
  samplePaired,
  captureMemory,
  measureTimed,
} from "./measure.mjs"
export { DEFAULT_RATES, estimateCost, formatUsd } from "./cost-model.mjs"
export { RESULTS_SCHEMA_VERSION, judgeAgreement, analyze, runSuite } from "./run.mjs"
export { formatBytes, formatMs, renderReport } from "./report.mjs"
export { validateResults } from "./results-contract.mjs"
