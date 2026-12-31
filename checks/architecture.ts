// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * `Architecture`: the module dependency graph obeys dependency-cruiser's rules.
 *
 * Reads: `src/`, which IPC's own self-contract retargets at `checks/`, `scripts/` and `bin/`. The
 * config is the package's own `.dependency-cruiser.{js,cjs,mjs,json,jsonc}` when one exists, else
 * the bundled `config/dependency-cruiser.cjs`. It is chosen when the contract is assembled, not per
 * run.
 *
 * Fails on any violation whose rule severity is `error`. Fails when dependency-cruiser printed no
 * JSON; an absent `src/` looks like this. Fails when it read 0 modules. Warns on `warn` and `info` violations when there is no
 * error.
 *
 * Exceptions: none in a registry. A rule is relaxed in the package's own dependency-cruiser config.
 *
 * Runs in the consumer `contract` job, in both git hooks, and in IPC's own self-contract.
 */
import type { CheckDefinitionConfig, PolicyResult } from "repo-contract"
import { describeAbnormalTermination, combineOutput, resolveConfig } from "./shared.js"

interface DepcruiseViolation {
  readonly from: string
  readonly to: string
  readonly rule?: { readonly name?: string; readonly severity?: string }
}

interface DepcruiseReport {
  readonly summary?: {
    readonly violations?: readonly DepcruiseViolation[]
    readonly totalCruised?: number
  }
}

export const ARCHITECTURE_CONFIG_CANDIDATES = [
  ".dependency-cruiser.js",
  ".dependency-cruiser.cjs",
  ".dependency-cruiser.mjs",
  ".dependency-cruiser.json",
  ".dependency-cruiser.jsonc",
]

function render(v: DepcruiseViolation): string {
  return `${v.from} -> ${v.to} [${v.rule?.name ?? "unknown-rule"}]`
}

/**
 * @returns the `Architecture` check, wired to the consumer's dependency-cruiser config or the bundled default.
 */
export function createArchitectureCheck(): CheckDefinitionConfig {
  const config = resolveConfig(ARCHITECTURE_CONFIG_CANDIDATES, "dependency-cruiser.cjs")

  return {
    run: ["depcruise", "src", "--config", config.path, "--output-type", "json", "--no-progress"],
    output: { format: "json" },
    policy: ({ result }): PolicyResult => {
      const terminated = describeAbnormalTermination(result, "dependency-cruiser")
      if (terminated) return { outcome: "fail", rationale: terminated }

      if (!result.output?.success) {
        const printed = combineOutput(result)
        return {
          outcome: "fail",
          rationale: `Architecture: dependency-cruiser output could not be parsed as JSON (does \`src/\` exist?). Create \`src/\` if it is missing, then run the check again.${printed ? `\n${printed}` : ""}`,
        }
      }

      const value: unknown = result.output.value
      // Stryker disable next-line ConditionalExpression: an equivalent mutant -- forcing
      // `typeof value !== "object"` to `false` only matters for a non-null, non-object primitive
      // (a string/number/boolean); every such value safely auto-boxes on `.summary` access
      // (returns `undefined`, never throws), so it falls through to the `!Array.isArray(violations)`
      // guard just below and produces the SAME "produced invalid JSON" rationale either way. Hand-
      // verified: forcing this to `false` leaves every test in architecture.test.ts passing
      // unchanged.
      if (typeof value !== "object" || value === null) {
        return {
          outcome: "fail",
          rationale:
            "Architecture: dependency-cruiser produced invalid JSON. Run `npx depcruise src` by hand and fix what it prints.",
        }
      }

      const { violations, totalCruised } = (value as DepcruiseReport).summary ?? {}
      if (!Array.isArray(violations)) {
        return {
          outcome: "fail",
          rationale:
            "Architecture: dependency-cruiser produced invalid JSON. Run `npx depcruise src` by hand and fix what it prints.",
        }
      }

      const errors = violations.filter((v) => v.rule?.severity === "error")
      const nonErrors = violations.filter((v) => v.rule?.severity !== "error")
      const cruised = totalCruised ?? 0
      const via = config.isBundled ? " (bundled baseline config)" : ""
      if (totalCruised === 0) {
        return {
          outcome: "fail",
          rationale:
            "Architecture: dependency-cruiser read 0 modules, so no dependency rule was checked. Put the package's code under the path this check reads (src/ by default), then run the check again.",
        }
      }

      if (errors.length > 0) {
        return {
          outcome: "fail",
          rationale: [
            `Architecture: ${String(errors.length)} error-severity violation(s) across ${String(cruised)} module(s)${via}. Fix each one:`,
            ...errors.map((v) => `- ${render(v)}`),
            ...(nonErrors.length > 0
              ? [`Plus ${String(nonErrors.length)} warn/info finding(s).`]
              : []),
          ].join("\n"),
        }
      }

      if (nonErrors.length > 0) {
        return {
          outcome: "warn",
          rationale: [
            `Architecture: ${String(nonErrors.length)} warn/info finding(s), 0 blocking, across ${String(cruised)} module(s)${via}. Fix each one you can:`,
            ...nonErrors.map((v) => `- ${render(v)}`),
          ].join("\n"),
        }
      }

      return {
        outcome: "pass",
        rationale: `Architecture: 0 violations across ${String(cruised)} module(s)${via}.`,
      }
    },
  }
}
