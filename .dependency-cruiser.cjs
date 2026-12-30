/**
 * This repository's override of the bundled dependency-cruiser baseline
 * (config/dependency-cruiser.cjs). `Architecture` (`checks/architecture.ts`)
 * prefers a consumer's own `.dependency-cruiser.cjs`, and this package runs its
 * own contract as a consumer (see repo-contract.config.ts).
 *
 * This repo has no `src/`; its code lives in `checks/`. So the one
 * `^src/`-scoped rule (`not-to-dev-dep`) is retargeted at `checks/`. Type
 * resolution uses `tsconfig.self.json`, which `include`s `checks/**\/*.ts`. The
 * published `tsconfig.json` baseline declares no `include`; consumers choose it.
 *
 * The orphan rule also leaves alone the modules this repo ships for others to load, which nothing here
 * imports: every file `package.json` exports (a consumer imports it) and the site's browser assets (the
 * generated pages load them). The run in repo-contract.config.ts also scans `eslint.config.mjs`, so the
 * rules it imports count as used.
 *
 * @type {import('dependency-cruiser').IConfiguration}
 */
// eslint-disable-next-line @typescript-eslint/no-require-imports -- dependency-cruiser only loads a CommonJS config (no ESM support), so this file must stay `.cjs`/`require`.
const BASELINE = require("./config/dependency-cruiser.cjs")
// eslint-disable-next-line @typescript-eslint/no-require-imports -- same reason as above: this file stays CommonJS.
const { exports: packageExports } = require("./package.json")

/**
 * @param {unknown} target - an `exports` value: a path, a fallback list, conditions mapping to more of
 *   them, or `null` (a subpath left out).
 * @returns {string[]} every path inside the package it names.
 */
function getPathsOf(target) {
  if (typeof target === "string") return target.startsWith("./") ? [target] : []
  if (target === null || typeof target !== "object") return []
  return Object.values(/** @type {Record<string, unknown>} */ (target)).flatMap(getPathsOf)
}

/**
 * @param {string} target - an exported path such as `./checks/*.ts`.
 * @returns {string} a pattern matching exactly the files it names. `*` matches across folders, as in Node.
 */
function getPatternOf(target) {
  const escaped = target.slice(2).replace(/[.+?^${}()|[\]\\]/gu, "\\$&")
  return `^${escaped.replaceAll("*", ".+")}$`
}

const SHIPPED = [...getPathsOf(packageExports).map(getPatternOf), "^scripts/site/assets/"]

module.exports = {
  ...BASELINE,
  forbidden: BASELINE.forbidden.map((rule) => {
    if (rule.name === "not-to-dev-dep") return { ...rule, from: { ...rule.from, path: "^checks/" } }
    if (rule.name === "no-orphans") {
      return { ...rule, from: { ...rule.from, pathNot: [...rule.from.pathNot, ...SHIPPED] } }
    }
    return rule
  }),
  options: {
    ...BASELINE.options,
    tsConfig: { fileName: "tsconfig.self.json" },
  },
}
