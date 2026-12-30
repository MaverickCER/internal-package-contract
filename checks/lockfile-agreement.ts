// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * `LockfileAgreement`: the lockfile records every dependency `package.json` declares, with the same spec.
 *
 * Reads, offline: package.json, the package.json of each workspace package the root declares, and package-lock.json,
 * through `scripts/check-lockfile-agreement.mjs`. The rule is `scripts/lockfile-agreement.mjs`: npm copies
 * `dependencies`, `devDependencies`, `peerDependencies` and `optionalDependencies` into the lockfile's entry for each
 * package (`packages[""]` for the root, `packages["<folder>"]` for a workspace package), so each field must match in
 * both directions.
 *
 * Fails on a dependency only package.json declares, one only the lockfile records, a spec that differs, a workspace
 * package with no lockfile entry, a lockfile with no `packages` map, and a file it cannot read or parse. Each message
 * names the file, the field, the name and both specs. Never warns. Passes when there is no package-lock.json.
 *
 * Exceptions: none. Run `npm install` and commit package-lock.json.
 *
 * A repository check: a workspace run executes it once, at the root, for every workspace package.
 */
import path from "node:path"
import type { CheckDefinitionConfig, PolicyResult } from "repo-contract"
import { PACKAGE_ROOT, parseToolEnvelope } from "./shared.js"

const SCRIPT_PATH = path.join(PACKAGE_ROOT, "scripts", "check-lockfile-agreement.mjs")

interface LockfileReport {
  readonly ok: boolean
  readonly state?: string
  readonly problems?: readonly string[]
}

/** @returns the `LockfileAgreement` check. */
export function createLockfileAgreementCheck(): CheckDefinitionConfig {
  return {
    run: ["node", SCRIPT_PATH],
    output: { format: "json" },
    policy: ({ result }): PolicyResult => {
      const envelope = parseToolEnvelope<LockfileReport>(
        result,
        "check-lockfile-agreement",
        "LockfileAgreement:",
      )
      if (!envelope.ok) return envelope.result
      const problems = envelope.value.problems ?? []
      if (problems.length > 0)
        return {
          outcome: "fail",
          rationale: [
            "LockfileAgreement: package-lock.json does not match package.json. Fix each one:",
            ...problems.map((problem) => `- ${problem}`),
          ].join("\n"),
        }
      return {
        outcome: "pass",
        rationale:
          envelope.value.state === "absent"
            ? "LockfileAgreement: no package-lock.json to compare."
            : "LockfileAgreement: package-lock.json records every dependency of package.json, with the same spec.",
      }
    },
  }
}
