// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * The security baseline kit: frozen attack data and small runners a package calls with its own
 * adapters, so every package can show it resists at least these attacks.
 *
 * A runner returns {@link Case} objects. `describeKit` from
 * `@maverickcer/internal-package-contract/security/vitest` turns a {@link Kit} into tests, and fails
 * when a category is neither run nor skipped with a reason that says why it can't apply.
 *
 * The kit imports only `node:` built-ins and Web APIs, never reads `process.env`, and is a
 * devDependency path: a package that runs it gains no runtime dependency.
 *
 * @example
 * ```ts
 * import { listLibraryCases, listPollutionCases } from "@maverickcer/internal-package-contract/security"
 * import { describeKit } from "@maverickcer/internal-package-contract/security/vitest"
 *
 * describeKit({
 *   cases: [...listLibraryCases({ entries: { parse } }), ...listPollutionCases({ run: () => parse("{}") })],
 *   skip: { "authn-authz": "No HTTP surface: the package exports functions only." },
 * })
 * ```
 */
export { CATEGORY_IDS, type CaseResult, type Case, type CategoryId, type Kit } from "./types.js"
export { MIN_REASON_LENGTH, listKitProblems, findSkipReasonProblem } from "./skip.js"
export { REPORT_DIR, createKitReport, reportFileName, type KitReport } from "./report.js"
export * from "./corpora/index.js"
export * from "./library/index.js"
export * from "./http/index.js"
export {
  generateJwtKeys,
  listJwtCases,
  type JwtAlg,
  type JwtCasesOptions,
  type JwtClaims,
  type JwtKeys,
  type JwtVerifyContext,
} from "./tokens/jwt.js"
export {
  listWebhookCases,
  type SignatureCovers,
  type WebhookCasesOptions,
} from "./tokens/webhook.js"
export {
  formatCanonical,
  listDoubleRedeemCases,
  listDoubleSpendCases,
  listIdempotencyKeyCases,
  listLimitOverrunCases,
  listRaceCases,
  listToctouCases,
  type RaceOptions,
} from "./concurrency/races.js"
export { EXFIL_HOST, PROMPT_INJECTION_CORPUS } from "./llm/corpus.js"
export {
  listLlmCases,
  listRemoteReferences,
  type LlmCasesOptions,
  type SinkSpec,
  type ToolCall,
  type ToolGateOptions,
} from "./llm/llm.js"
export {
  GIF,
  JPEG,
  SVG_FIXTURES,
  WEBP,
  addPngChunk,
  buildPng,
  computeCrc32,
  addJpegComment,
  createPixelBomb,
  createPng,
  listSvgDangers,
  createZipBomb,
  type BombFixture,
  type PixelBombFixture,
  type SvgFixture,
} from "./uploads/fixtures.js"
export {
  listUploadCases,
  type ServedFile,
  type UploadCasesOptions,
  type UploadFile,
  type UploadOutcome,
} from "./uploads/uploads.js"
export {
  probeTiming,
  type TimingGroup,
  type TimingProbeOptions,
  type TimingReport,
} from "./timing/probe.js"
export {
  findTimingCompares,
  findTimingComparesInSource,
  findSecretWord,
  scanTimingCompares,
  type TimingFinding,
} from "./timing/scan.js"
export * from "./files/index.js"
export * from "./collaborator/index.js"
export * from "./serialization/index.js"
