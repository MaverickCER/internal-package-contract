// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * `Licenses`: every production dependency carries a license the package's policy approves.
 *
 * Reads: `package-lock.json` (lockfile v2 or v3) for the installed packages and whether only development needs each,
 * then each installed package's own `package.json` for its license, through `scripts/licenses.mjs`. The policy is
 * the package's `.licensee.json` (licensee 13's format: `licenses.spdx`, `licenses.blueOak`, `licenses.osi`,
 * `packages`, `corrections`, `ignore`), or OSI approval alone when there is none, as `licensee --osi` judges. The
 * verdicts are licensee 13's rules on licensee's own data packages (SPDX parsing and matching, the OSI list, the Blue
 * Oak Council ratings and the crowdsourced corrections), without licensee's npm toolchain.
 *
 * Fails when a production dependency's license is missing, is not an SPDX expression, or is not approved; when
 * `.licensee.json` is not JSON or is not a configuration licensee accepts; and when there is no v2 or v3
 * `package-lock.json`. Each message names the package, its version and its license, and what to change. Never warns.
 *
 * Exceptions: none. Approve a license or a package version in `.licensee.json`, or replace the dependency.
 *
 * Runs in the consumer `contract` job, in both git hooks and in IPC's own self-contract.
 */
import path from "node:path"
import type { CheckDefinitionConfig, PolicyResult } from "repo-contract"
import { PACKAGE_ROOT, parseToolEnvelope } from "./shared.js"

const SCRIPT_PATH = path.join(PACKAGE_ROOT, "scripts", "licenses.mjs")

type LicensesReport =
  | {
      readonly ok: true
      readonly source: ".licensee.json" | "--osi"
      readonly evaluated: number
      readonly unapproved: readonly {
        readonly name: string
        readonly version: string
        readonly license?: unknown
      }[]
    }
  | { readonly ok: false; readonly reason: string }

/** @returns the `Licenses` check. */
export function createLicensesCheck(): CheckDefinitionConfig {
  return {
    run: ["node", SCRIPT_PATH],
    output: { format: "json" },
    policy: ({ result }): PolicyResult => {
      const envelope = parseToolEnvelope<LicensesReport>(result, "node", "Licenses:")
      if (!envelope.ok) return envelope.result
      const report = envelope.value
      if (!report.ok)
        return {
          outcome: "fail",
          rationale: `Licenses: the check cannot judge the licenses. Fix this, then run the contract again:\n- ${report.reason}`,
        }
      const usesFile = report.source === ".licensee.json"
      if (report.unapproved.length === 0)
        return {
          outcome: "pass",
          rationale: `Licenses: found 0 of ${String(report.evaluated)} production dependencies ${
            usesFile
              ? "with a license .licensee.json does not approve"
              : "without an OSI-approved license"
          }.`,
        }
      return {
        outcome: "fail",
        rationale: [
          `Licenses: found ${String(report.unapproved.length)} production dependency(ies) ${
            usesFile ? "that .licensee.json does not approve" : "without an OSI-approved license"
          }:`,
          ...report.unapproved.map(
            ({ name, version, license }) =>
              `- ${name}@${version}: ${license === undefined ? "unknown license" : String(license)}`,
          ),
          usesFile
            ? "Replace each one, or approve its license (licenses.spdx, licenses.blueOak) or its version (packages) in .licensee.json, then run the contract again."
            : "Replace each one, or create a .licensee.json that approves it, then run the contract again.",
        ].join("\n"),
      }
    },
  }
}
