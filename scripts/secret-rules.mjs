// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The secretlint rules a scan runs with: the bundled ones (`config/secretlint.config.json`), and what a package's own
// config adds to them. A package's config can add rules and allow a value it explains; it cannot take a bundled rule
// away, because a scan that quietly looks for less still says it found nothing.

/** The preset every scan runs. */
export const PRESET_RULE = "@secretlint/secretlint-rule-preset-recommend"
/** The rule that holds the token formats the preset does not know. */
export const PATTERN_RULE = "@secretlint/secretlint-rule-pattern"

/** What turns a rule off, or part of it. */
const OFF_SWITCHES = ["disabled", "allowMessageIds"]

/** @returns {any[]} the rules a config or a preset lists. */
const getRules = (holder) => (Array.isArray(holder?.rules) ? holder.rules : [])

/**
 * What a package's own config takes away from the bundled rules.
 * @param {any} own - the package's config, as written.
 * @returns {string[]} one sentence for each problem, with what to do.
 */
export function getSecretRuleProblems(own) {
  const preset = getRules(own).find((rule) => rule.id === PRESET_RULE)
  if (preset === undefined)
    return [`It does not list ${PRESET_RULE}. Add { "id": "${PRESET_RULE}" } to its "rules".`]
  const patterns = getRules(own).filter((rule) => rule.id === PATTERN_RULE)
  return [preset, ...getRules(preset), ...patterns].flatMap((rule) =>
    OFF_SWITCHES.filter((key) => rule[key] !== undefined && rule[key] !== false).map(
      (key) =>
        `It sets "${key}" on ${rule.id}. Remove that, and list the exact value to allow in the rule's "allows" option.`,
    ),
  )
}

/**
 * The package's preset with what the bundled preset allows, such as the sample key AWS publishes.
 * @param {any} preset - the preset as the package's config lists it.
 * @param {any[]} allowed - the bundled preset's rules, each with an `allows` option.
 * @returns {any} the preset with each rule's own and bundled allows joined.
 */
function withBundledAllows(preset, allowed) {
  if (allowed.length === 0) return preset
  const rules = getRules(preset)
  const joined = allowed.map((rule) => {
    const own = rules.find((candidate) => candidate.id === rule.id)
    const allows = [...(own?.options?.allows ?? []), ...rule.options.allows]
    return { ...own, id: rule.id, options: { ...own?.options, allows } }
  })
  const ids = new Set(allowed.map((rule) => rule.id))
  return { ...preset, rules: [...rules.filter((rule) => !ids.has(rule.id)), ...joined] }
}

/**
 * Adds the bundled token formats, and what the bundled preset allows, to a package's own config.
 * @param {any} own - the package's config, with no problem.
 * @param {any} bundled - the bundled config.
 * @returns {any} the config to scan with: the package's rules, and one pattern rule with the bundled formats and the
 *   package's own formats and allows.
 */
export function withBundledPatterns(own, bundled) {
  const listed = [...getRules(own), ...getRules(bundled)].filter((rule) => rule.id === PATTERN_RULE)
  const collect = (key) => listed.flatMap((rule) => rule.options?.[key] ?? [])
  const pattern = {
    id: PATTERN_RULE,
    options: { allows: collect("allows"), patterns: collect("patterns") },
  }
  const allowed = getRules(getRules(bundled).find((rule) => rule.id === PRESET_RULE)).filter(
    (rule) => rule.options?.allows !== undefined,
  )
  const rules = getRules(own)
    .filter((rule) => rule.id !== PATTERN_RULE)
    .map((rule) => (rule.id === PRESET_RULE ? withBundledAllows(rule, allowed) : rule))
  return { ...own, rules: [...rules, pattern] }
}
