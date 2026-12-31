// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * `Packaging`: the tarball npm would publish is laid out the way a consumer's tools expect.
 *
 * Reads: a tarball `scripts/run-publint.mjs` packs with `--ignore-scripts`; that script runs `publint` on it.
 * The verdict is repo-contract's own `publint` preset's: a packaging error fails, and a warning or suggestion
 * is reported. The same run fails a tarball that holds a private note, `TODO.md` or `BACKLOG.md` at any depth
 * (`scripts/pack/private-notes.mjs`), and names each one with how to keep it out.
 *
 * Exceptions: none.
 *
 * Runs after `Tests`, as `TypeResolution` does, so two packs never race. IPC's own self-contract does not run it;
 * `repo-contract.config.ts` says why.
 */
import path from "node:path"
import { fileURLToPath } from "node:url"
import type { CheckDefinitionConfig } from "repo-contract"
import { publint } from "repo-contract/presets"

const SCRIPT_PATH = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "scripts",
  "run-publint.mjs",
)

export const PACKAGING_CHECK: CheckDefinitionConfig = {
  ...publint,
  run: ["node", SCRIPT_PATH],
}
