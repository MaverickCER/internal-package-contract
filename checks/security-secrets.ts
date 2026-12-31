// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * `SecuritySecrets`: no secret is committed, and none is in what the package publishes, as secretlint finds them.
 *
 * Reads: the files git tracks (one that `.gitignore` also names included), the untracked files git does not ignore,
 * and the files `npm publish` would send, `dist/` among them. Lockfiles are left out. The rules are the bundled
 * `config/secretlint.config.json`: secretlint's recommended preset, and the token formats the preset does not know. The
 * package's own `.secretlintrc.*` or `secretlint.config.*` adds to them (`scripts/secret-scan.mjs`).
 *
 * Fails on every finding, as repo-contract's `securitySecrets` preset does on secretlint's report. Fails when the
 * package's own config leaves out the preset, turns a bundled rule off (`disabled`) or silences its messages
 * (`allowMessageIds`). Fails when the files cannot be listed: outside a git repository, or when `npm pack` fails.
 *
 * It finds a secret by its format. A password, or a random token with no fixed prefix, has none, so it is not found;
 * neither is a secret in an earlier commit.
 *
 * Exceptions: a value that is no secret goes into its rule's `allows` option in the package's own config, or under a
 * `secretlint-disable` comment, which `Suppressions` reads back.
 *
 * Runs in the consumer `contract` job, in both git hooks, and in IPC's own self-contract.
 */
import type { CheckDefinitionConfig } from "repo-contract"
import { securitySecrets as securitySecretsPreset } from "repo-contract/presets"
import { findFirstExisting } from "./shared.js"
import path from "node:path"
import { fileURLToPath } from "node:url"

const RUN_SECRETLINT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../scripts/run-secretlint.mjs",
)

const CONFIG_CANDIDATES = [
  ".secretlintrc.json",
  ".secretlintrc.jsonc",
  ".secretlintrc.yml",
  ".secretlintrc.yaml",
  ".secretlintrc.js",
  ".secretlintrc",
  "secretlint.config.js",
  "secretlint.config.mjs",
]

/** @returns the `SecuritySecrets` check. */
export function createSecuritySecretsCheck(): CheckDefinitionConfig {
  const own = findFirstExisting(CONFIG_CANDIDATES)
  return {
    ...securitySecretsPreset,
    run: [
      "node",
      RUN_SECRETLINT,
      "--output",
      "reports/secretlint.json",
      ...(own === undefined ? [] : ["--secretlintrc", path.resolve(own)]),
    ],
  }
}
