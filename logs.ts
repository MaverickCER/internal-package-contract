// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * The hooks that keep one log per check as a contract runs, re-exported from `repo-contract` so a package that
 * wires its own run (`runRepoContract(config, { onEvidence, onVerdict })`) takes them from here and does not
 * have to install `repo-contract` just for them:
 *
 * ```ts
 * import { runRepoContract } from "repo-contract"
 * import {
 *   createEvidenceLogHandler,
 *   createVerdictLogHandler,
 * } from "@maverickcer/internal-package-contract/logs"
 *
 * await runRepoContract(config, {
 *   onEvidence: createEvidenceLogHandler(),
 *   onVerdict: createVerdictLogHandler(),
 * })
 * ```
 *
 * The raw output of each check is saved the moment its evidence exists, and its verdict is prepended to the top
 * of the same file the moment its policy returns it. `internal-package-contract` itself runs the contract this way.
 *
 * @remarks
 * This module declares no behaviour of its own. `createRepoContractLogs`, `createEvidenceLogHandler` and
 * `createVerdictLogHandler` are `repo-contract`'s `repoContractLogs`, `onEvidenceSaveToRepoContractLogs` and
 * `onVerdictPrependRepoContractLogs` under verb-first names; the two constants and the types keep their names. The
 * behaviour below is what the installed `repo-contract` declares for those exports; read its `helpers` types for the
 * full option list. The types are repo-contract 0.16's, so `RepoContractLogs` has `has` and `prependVerdict`, and
 * `RepoContractLogsFileSystem` has `mkdir`, `readdir` and `rm`.
 *
 * Writes: the hooks write one `.log` file per check under `reports/contract/logs` (relative to `cwd`, by
 * default). Creating the `onEvidence` hook removes the `.log` files of an earlier run. With the default
 * `"failing"` mode, the log of a check that passed is removed once its verdict is known. `mode: "off"`
 * keeps none. A log that cannot be written is reported once through `onProblem`, which ignores it by
 * default; the hooks do not throw.
 *
 * @see `repo-contract/helpers` for the definitions these names are re-exported from.
 */
export {
  onEvidenceSaveToRepoContractLogs as createEvidenceLogHandler,
  onVerdictPrependRepoContractLogs as createVerdictLogHandler,
  REPO_CONTRACT_LOG_DIRECTORY,
  REPO_CONTRACT_LOG_EVIDENCE_MARKER,
  repoContractLogs as createRepoContractLogs,
} from "repo-contract/helpers"
export type {
  RepoContractLogMode,
  RepoContractLogs,
  RepoContractLogsFileSystem,
  RepoContractLogsOptions,
} from "repo-contract/helpers"
