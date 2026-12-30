// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Declares a benchmark suite and refuses one that is not documented. A benchmark nobody can interpret is
// noise, so the documentation is part of the definition. That means why each function is measured, what poor
// performance would mean, and its expected big-O with the reason. It also means every variable that can change
// its cost, and what each benchmark covers of the public functions (coverage/accounting.mjs). `defineSuite`
// collects every gap and throws one `SuiteDefinitionError` listing all of them; run-suite.mjs prints it and
// exits 1. Defaults are applied for `tiers` (the standard ladder) and `workload.typicalN`.

import { parseAccounting } from "../coverage/accounting.mjs"
import { STANDARD_TIERS, validateTiers } from "./tiers.mjs"

/**
 * The notation that names each {@link ComplexityClass}, for example `O(n)` for `linear`.
 *
 * @remarks
 * The object is frozen. Its key order is the order of the classes from cheapest to dearest, and
 * {@link agreement} relies on it. The object is a lookup only: it reads nothing and writes nothing.
 *
 * @example
 * ```ts
 * import { COMPLEXITY_NOTATION } from "@maverickcer/internal-package-contract/benchmark"
 *
 * console.log(COMPLEXITY_NOTATION.linear) // "O(n)"
 * console.log(COMPLEXITY_NOTATION["cubic-or-worse"]) // "O(n³) or worse"
 * ```
 *
 * @see {@link ComplexityClass}
 */
export const COMPLEXITY_NOTATION = Object.freeze({
  constant: "O(1)",
  logarithmic: "O(log n)",
  linear: "O(n)",
  linearithmic: "O(n log n)",
  quadratic: "O(n²)",
  "cubic-or-worse": "O(n³) or worse",
})

/**
 * Builds the name of one measured group: `fn:<id>`, then `@<variant>` for a variant, then `#<variable>` for
 * a swept variable other than the suite's unit.
 *
 * @remarks
 * The function joins strings and checks nothing. An id, variant or variable that contains `@` or `#` gives
 * a name that {@link parseGroup} reads back differently.
 *
 * @param {string} id - the function's id.
 * @param {string | undefined} [variant] - the variant's name.
 * @param {string | undefined} [variable] - a swept variable other than the suite's unit.
 * @returns {string} the group name.
 * @example
 * ```ts
 * import { formatGroupName } from "@maverickcer/internal-package-contract/benchmark"
 *
 * console.log(formatGroupName("parse")) // "fn:parse"
 * console.log(formatGroupName("parse", "cached", "depth")) // "fn:parse@cached#depth"
 * ```
 *
 * @see {@link parseGroup}
 */
export function formatGroupName(id, variant, variable) {
  return `fn:${id}${variant === undefined ? "" : `@${variant}`}${variable === undefined ? "" : `#${variable}`}`
}

/**
 * Splits a group name written by {@link formatGroupName} into its parts.
 *
 * @remarks
 * Only a name that starts with `fn:` is a function's group. The end-to-end groups (`end-to-end:baseline`
 * and the like) are not, and give `undefined`. Pure; never throws.
 *
 * @param {string} group - a group name as {@link formatGroupName} writes it.
 * @returns {{ id: string, variant?: string, variable?: string } | undefined} its parts, or `undefined` for a group that is not a function's.
 * @example
 * ```ts
 * import { parseGroup } from "@maverickcer/internal-package-contract/benchmark"
 *
 * console.log(parseGroup("fn:parse@cached#depth")) // { id: "parse", variant: "cached", variable: "depth" }
 * console.log(parseGroup("end-to-end:baseline")) // undefined
 * ```
 *
 * @see {@link formatGroupName}
 */
export function parseGroup(group) {
  const match = /^fn:([^@#]+)(?:@([^#]+))?(?:#(.+))?$/.exec(group)
  if (match === null) return undefined
  return {
    id: match[1],
    ...(match[2] === undefined ? {} : { variant: match[2] }),
    ...(match[3] === undefined ? {} : { variable: match[3] }),
  }
}

/**
 * Picks the growth class and reason that apply to one measured group.
 *
 * @remarks
 * The first that exists wins: the swept variable's entry in `fn.sweeps` (when `variable` names one), then
 * the variant's own `expectedComplexity`, then the function's. A variant that has its own class has its own
 * reason too.
 *
 * @param {object} fn - a function entry.
 * @param {object | undefined} variant - one of its variants, if measured as one.
 * @param {string | undefined} [variable] - the swept variable the group varies, when it is not the unit.
 * @returns {{ expectedComplexity: string, complexityReason: string }} the expectation.
 * @throws TypeError when `fn` is `undefined` or `null`. Pass the suite's function entry.
 * @example
 * ```ts
 * import { getExpectation } from "@maverickcer/internal-package-contract/benchmark"
 *
 * const fn = { expectedComplexity: "linear", complexityReason: "It visits each record once." }
 * console.log(getExpectation(fn).expectedComplexity) // "linear"
 * ```
 *
 * @see {@link defineSuite}
 */
export function getExpectation(fn, variant, variable) {
  const sweep = fn.sweeps?.find((s) => s.variable === variable)
  if (sweep !== undefined) {
    return {
      expectedComplexity: sweep.expectedComplexity,
      complexityReason: sweep.complexityReason,
    }
  }
  return variant?.expectedComplexity === undefined
    ? { expectedComplexity: fn.expectedComplexity, complexityReason: fn.complexityReason }
    : { expectedComplexity: variant.expectedComplexity, complexityReason: variant.complexityReason }
}

/**
 * Thrown by {@link defineSuite} with every documentation or shape problem found.
 *
 * @remarks
 * The message lists each problem on its own line after `The benchmark suite is not valid:`. `problems`
 * holds the same list as an array. `name` is `"SuiteDefinitionError"`.
 *
 * @example
 * ```ts
 * import { SuiteDefinitionError, defineSuite } from "@maverickcer/internal-package-contract/benchmark"
 *
 * try {
 *   // A suite read from JSON is not checked by the compiler, so defineSuite checks it.
 *   defineSuite(JSON.parse("{}"))
 * } catch (error) {
 *   if (error instanceof SuiteDefinitionError) console.log(error.problems.length > 0) // true
 * }
 * ```
 *
 * @see {@link defineSuite}
 */
export class SuiteDefinitionError extends Error {
  /** @param {readonly string[]} problems - every problem found. */
  constructor(problems) {
    super(
      `The benchmark suite is not valid:\n${problems.map((problem) => `- ${problem}`).join("\n")}`,
    )
    this.name = "SuiteDefinitionError"
    this.problems = problems
  }
}

const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

/**
 * @param {unknown} value - a candidate identifier.
 * @returns {boolean} whether it is a kebab-case string (a number or an object never is).
 */
const getIsKebab = (value) => typeof value === "string" && KEBAB.test(value)

/**
 * Reads `key` off `value`, tolerating a missing value. A definition under validation may be
 * anything. The validator reports every gap in it instead of crashing.
 * @param {any} value - what to read from.
 * @param {string} key - the property to read.
 * @returns {any} the property, or `undefined`.
 */
const get = (value, key) => value?.[key]

/** The longest sentence BENCHMARKS.md prints from a suite, the family's writing limit. */
export const MAX_SENTENCE_WORDS = 25

/** @param {string} text @returns {string[]} its words. */
const getWords = (text) => text.split(/\s/u).filter(Boolean)

/**
 * @param {string} value - text a suite supplies.
 * @returns {string | undefined} its first sentence over MAX_SENTENCE_WORDS words, counting a code span as one word.
 */
export function getLongSentence(value) {
  return value
    .replaceAll(/`[^`]*`/gu, "code")
    .split(/(?<=[.!?])\s/u)
    .find((sentence) => getWords(sentence).length > MAX_SENTENCE_WORDS)
}

function getText(value, at, problems, minLength = 20) {
  if (typeof value !== "string" || value.trim().length < minLength) {
    problems.push(
      `${at} must be a real explanation (at least ${String(minLength)} characters), not a placeholder. Write a real explanation.`,
    )
    return
  }
  const long = getLongSentence(value)
  if (long !== undefined) {
    const words = getWords(long)
    problems.push(
      `${at} has a sentence of ${String(words.length)} words ("${words.slice(0, 8).join(" ")} ..."). BENCHMARKS.md prints it as written. Split it into sentences of at most ${String(MAX_SENTENCE_WORDS)} words.`,
    )
  }
}

function validateVariables(variables, at, problems) {
  if (!Array.isArray(variables) || variables.length === 0) {
    problems.push(
      `${at}.variables must list every variable that could change this benchmark's cost (input size, payload shape, cache state, concurrency...), each marked "swept", "variant" or "fixed". Add the variables list.`,
    )
    return
  }
  variables.forEach((variable, index) => {
    const here = `${at}.variables[${String(index)}]`
    const name = get(variable, "name")
    if (typeof name !== "string" || name.trim() === "")
      problems.push(`${here}.name is required. Add a name.`)
    getText(get(variable, "description"), `${here}.description`, problems, 10)
    const how = get(variable, "how")
    if (!["swept", "variant", "fixed"].includes(how)) {
      problems.push(
        `${here}.how must be "swept" (the tier axis), "variant" (a measured variant) or "fixed" (held constant on purpose). Set how to one of them.`,
      )
    }
    if (how === "fixed" && get(variable, "value") === undefined) {
      problems.push(
        `${here}.value is required for a "fixed" variable; say what it was held at. Add the value.`,
      )
    }
  })
}

/** A runnable is EITHER `{ call, createInput }` (an imported function and the arguments to give it) OR `{ setup?, run }`. */
function validateRunnable(runnable, at, problems) {
  // `input` is not a key and has no alias: a suite that uses it is told the key is createInput.
  if (get(runnable, "input") !== undefined)
    problems.push(`${at}.input was renamed createInput. Rename the key to createInput.`)
  const hasCall = get(runnable, "call") !== undefined
  if (hasCall) {
    if (typeof runnable.call !== "function")
      problems.push(`${at}.call must be the function to benchmark. Set call to that function.`)
    if (typeof runnable.createInput !== "function") {
      problems.push(
        `${at}.createInput must be a function of n returning the argument list for call. Set createInput to that function.`,
      )
    }
    if (runnable.run !== undefined || runnable.setup !== undefined) {
      problems.push(
        `${at} must use either call/createInput or setup/run, not both. Remove one of the two forms.`,
      )
    }
    return
  }
  if (typeof get(runnable, "run") !== "function")
    problems.push(
      `${at}.run must be a function (or give call and createInput). Set run to a function.`,
    )
  const setup = get(runnable, "setup")
  if (setup !== undefined && typeof setup !== "function")
    problems.push(`${at}.setup must be a function. Set setup to a function or remove it.`)
}

/**
 * Turns the call/createInput shorthand into setup/run. The function under test is invoked as
 * `call(...createInput(n, variantOptions))`. A suite can then import real functions and describe only how
 * to build their arguments at size n.
 */
function normalizeRunnable(runnable) {
  if (runnable.call === undefined) return runnable
  const { call, createInput, ...rest } = runnable
  return {
    ...rest,
    setup: (n, options, context) => createInput(n, options, context),
    run: (args) => call(...args),
  }
}

/**
 * A function whose cost depends on more than one input declares each one it can sweep. The suite's
 * unit is the first; every other is a `sweeps` entry. Each is measured with the others at their
 * base values and gets its own growth class, so one big-O never mixes two variables.
 */
function validateSweeps(benchmark, at, unit, problems) {
  const sweeps = get(benchmark, "sweeps")
  if (sweeps === undefined) return
  if (!Array.isArray(sweeps) || sweeps.length === 0) {
    problems.push(
      `${at}.sweeps must list at least one variable, or be left out. Add a variable or remove sweeps.`,
    )
    return
  }
  const seen = new Set()
  sweeps.forEach((sweep, index) => {
    const here = `${at}.sweeps[${String(index)}]`
    const name = get(sweep, "variable")
    if (!getIsKebab(name))
      problems.push(`${here}.variable must be kebab-case. Rename it in kebab-case.`)
    else if (name === unit) {
      problems.push(
        `${here}.variable "${name}" is the suite's own unit, which is always swept. Remove it from the sweeps.`,
      )
    } else if (seen.has(name))
      problems.push(`${here}.variable "${name}" is listed twice. Remove the duplicate.`)
    seen.add(name)
    getText(get(sweep, "description"), `${here}.description`, problems, 10)
    for (const key of ["baseValue", "primaryValue"]) {
      const value = get(sweep, key)
      if (key === "baseValue" || value !== undefined) {
        if (!Number.isInteger(value) || value <= 0) {
          problems.push(
            `${here}.${key} must be a positive integer${key === "baseValue" ? ": the value held while another variable is swept" : ": the value the unit is held at while this one is swept (default: the typical size)"}. Set it to a positive integer.`,
          )
        }
      }
    }
    if (!Object.hasOwn(COMPLEXITY_NOTATION, get(sweep, "expectedComplexity"))) {
      problems.push(
        `${here}.expectedComplexity must be one of: ${Object.keys(COMPLEXITY_NOTATION).join(", ")}. Set it to one of them.`,
      )
    }
    getText(get(sweep, "complexityReason"), `${here}.complexityReason (why that big-O)`, problems)
    const tiers = get(sweep, "tiers")
    if (tiers !== undefined) {
      problems.push(
        ...validateTiers(tiers).map((problem) => `${here}.tiers: ${problem}. Fix the tier list.`),
      )
    }
    const variables = get(benchmark, "variables")
    const declared =
      Array.isArray(variables) &&
      variables.some(
        (variable) => get(variable, "name") === name && get(variable, "how") === "swept",
      )
    if (!declared) {
      problems.push(
        `${here}.variable "${String(name)}" must also be listed in ${at}.variables as "swept". Add it to the variables list.`,
      )
    }
  })
}

/**
 * What a benchmark says about each parameter (or key) of the public functions it exercises.
 * `covers` maps a function name to a parameter path (`options`, or `options.cache`). Each path maps
 * to one of the forms in accounting.mjs.
 */
function validateCovers(benchmark, at, problems) {
  const covers = get(benchmark, "covers")
  if (covers === undefined) return
  if (covers === null || typeof covers !== "object" || Array.isArray(covers)) {
    problems.push(
      `${at}.covers must map each public function it exercises to its parameters. Add the covers map.`,
    )
    return
  }
  // Stryker disable next-line ArrayDeclaration: equivalent -- a placeholder string has no variable name, so it matches no sweep.
  const sweeps = (get(benchmark, "sweeps") ?? []).map((sweep) => get(sweep, "variable"))
  // Stryker disable next-line ArrayDeclaration: equivalent -- a placeholder string has no name, so it matches no variant.
  const variants = (get(benchmark, "variants") ?? []).map((variant) => get(variant, "name"))
  for (const [name, parameters] of Object.entries(covers)) {
    const here = `${at}.covers.${name}`
    if (parameters === null || typeof parameters !== "object" || Array.isArray(parameters)) {
      problems.push(
        `${here} must map each parameter or key to what the benchmark does with it. Write what the benchmark does with each one.`,
      )
      continue
    }
    for (const [path, value] of Object.entries(parameters)) {
      const accounting = parseAccounting(value)
      if (accounting === undefined) {
        problems.push(
          `${here}.${path} must be "swept", "sweep:<variable>", "variant:<name>", "fixed: <why>" or "not covered: <why>" (a reason is at least 10 characters). Set it to one of those forms.`,
        )
      } else if (accounting.kind === "sweep" && !sweeps.includes(accounting.name)) {
        problems.push(
          `${here}.${path} names the sweep "${accounting.name}", which ${at} does not declare. Declare that sweep or fix the name.`,
        )
      } else if (accounting.kind === "variant" && !variants.includes(accounting.name)) {
        problems.push(
          `${here}.${path} names the variant "${accounting.name}", which ${at} does not declare. Declare that variant or fix the name.`,
        )
      }
    }
  }
}

function validateBenchmark(benchmark, at, problems, { needsId, unit }) {
  if (needsId && !getIsKebab(get(benchmark, "id")))
    problems.push(
      `${at}.id must be kebab-case (letters, digits, "-"). Rename the id in kebab-case.`,
    )
  getText(get(benchmark, "why"), `${at}.why (why this is benchmarked)`, problems)
  getText(
    get(benchmark, "poorPerformanceMeans"),
    `${at}.poorPerformanceMeans (what slow would mean for a user)`,
    problems,
  )
  if (!Object.hasOwn(COMPLEXITY_NOTATION, get(benchmark, "expectedComplexity"))) {
    problems.push(
      `${at}.expectedComplexity must be one of: ${Object.keys(COMPLEXITY_NOTATION).join(", ")}. Set it to one of them.`,
    )
  }
  getText(get(benchmark, "complexityReason"), `${at}.complexityReason (why that big-O)`, problems)
  validateVariables(get(benchmark, "variables"), at, problems)
  validateSweeps(benchmark, at, unit, problems)
  validateCovers(benchmark, at, problems)
  validateRunnable(benchmark, at, problems)
  const tiers = get(benchmark, "tiers")
  if (tiers !== undefined) {
    problems.push(
      ...validateTiers(tiers, 4).map((problem) => `${at}.tiers: ${problem}. Fix the tier list.`),
    )
    getText(
      get(benchmark, "tiersReason"),
      `${at}.tiersReason (why this function cannot be measured on the standard ladder)`,
      problems,
    )
  }
  for (const [index, variant] of (get(benchmark, "variants") ?? []).entries()) {
    const here = `${at}.variants[${String(index)}]`
    if (!getIsKebab(get(variant, "name")))
      problems.push(`${here}.name must be kebab-case. Rename it in kebab-case.`)
    getText(get(variant, "description"), `${here}.description`, problems, 10)
    // A variant may grow differently from the function as a whole, such as a scoped run that
    // ignores most of the input. It then states its own expectation and the mechanism.
    const expected = get(variant, "expectedComplexity")
    if (expected !== undefined) {
      if (!Object.hasOwn(COMPLEXITY_NOTATION, expected)) {
        problems.push(
          `${here}.expectedComplexity must be one of: ${Object.keys(COMPLEXITY_NOTATION).join(", ")}. Set it to one of them.`,
        )
      }
      getText(
        variant.complexityReason,
        `${here}.complexityReason (why this variant differs)`,
        problems,
      )
    }
  }
  for (const [index, excluded] of (get(benchmark, "notCovered") ?? []).entries()) {
    const reason = get(excluded, "reason")
    if (
      typeof get(excluded, "name") !== "string" ||
      typeof reason !== "string" ||
      reason.length < 10
    ) {
      problems.push(
        `${at}.notCovered[${String(index)}] needs a name and a reason it is excluded. Add both to each entry.`,
      )
    } else getText(reason, `${at}.notCovered[${String(index)}].reason`, problems, 10)
  }
}

/**
 * Checks a benchmark suite and returns it with defaults applied.
 *
 * @remarks
 * A benchmark nobody can interpret is noise, so the documentation is part of the definition: why each
 * function is measured, what poor performance would mean, the expected growth class with its reason, every
 * variable that can change the cost, and what each benchmark covers of the public functions. Every gap is
 * collected and thrown together, not one at a time.
 *
 * Defaults: `tiers` is {@link STANDARD_TIERS}, and `workload.typicalN` is 640, which must be one of the
 * tiers. The `call` and `createInput` shorthand is turned into `setup` and `run`. The returned object is frozen
 * at its top level and its `workload` is frozen; the nested entries are not. Nothing is run or read from
 * disk.
 *
 * @param {object} suite - the suite definition (see the scaffolded benchmarks/suite.mjs for the full shape).
 * @returns {object} the same suite, frozen, with defaults applied (`tiers`, `workload.typicalN`).
 * @throws {@link SuiteDefinitionError} when anything is missing, malformed or undocumented. Its `problems`
 *   list names each one by path. Fix them and call again.
 * @example
 * ```ts
 * import { defineSuite } from "@maverickcer/internal-package-contract/benchmark"
 *
 * export default defineSuite({
 *   package: { name: "my-package", version: "1.0.0" },
 *   workload: { unit: "record", description: "One record in the input list." },
 *   endToEnd: {
 *     purpose: "Shows what routing records through the package adds to a plain loop over them.",
 *     baseline: {
 *       description: "Loops over the records without the package.",
 *       setup: (n) => Array.from({ length: n }, (_, index) => index),
 *       run: (records: number[]) => records.length,
 *     },
 *     withPackage: {
 *       description: "Handles the same records through the package.",
 *       setup: (n) => Array.from({ length: n }, (_, index) => index),
 *       run: (records: number[]) => records.length,
 *     },
 *     variables: [{ name: "record", description: "The number of records.", how: "swept" }],
 *   },
 *   functions: [
 *     {
 *       id: "parse-records",
 *       name: "parseRecords",
 *       why: "Every call of the package parses records, so this is the package's own cost.",
 *       poorPerformanceMeans: "A slow parse delays every request that reads records.",
 *       expectedComplexity: "linear",
 *       complexityReason: "It visits each record once and does constant work for each.",
 *       variables: [{ name: "record", description: "The number of records.", how: "swept" }],
 *       setup: (n) => Array.from({ length: n }, (_, index) => index),
 *       run: (records: number[]) => records.length,
 *     },
 *   ],
 * })
 * ```
 *
 * @see {@link Suite}
 * @see {@link runSuite}
 * @see `benchmarks/WRITING-BENCHMARKS.md`
 */
export function defineSuite(suite) {
  const problems = []
  const packageName = get(get(suite, "package"), "name")
  if (typeof packageName !== "string" || packageName === "")
    problems.push("package.name is required. Add the package name.")
  const workload = get(suite, "workload")
  getText(
    get(workload, "description"),
    "workload.description (what one unit of `n` is)",
    problems,
    10,
  )
  const unit = get(workload, "unit")
  if (typeof unit !== "string" || unit === "")
    problems.push('workload.unit is required (e.g. "record"). Add the unit.')

  const tiers = get(suite, "tiers") ?? STANDARD_TIERS
  problems.push(...validateTiers(tiers).map((problem) => `tiers: ${problem}. Fix the tier list.`))
  const typicalN = get(workload, "typicalN") ?? 640
  if (!tiers.includes(typicalN))
    problems.push(
      `workload.typicalN (${String(typicalN)}) must be one of the tiers. Set typicalN to one of the tiers.`,
    )

  const endToEnd = get(suite, "endToEnd")
  getText(
    get(endToEnd, "purpose"),
    "endToEnd.purpose (what the end-to-end benchmark shows and why it matters)",
    problems,
  )
  getText(
    get(get(endToEnd, "baseline"), "description"),
    "endToEnd.baseline.description (the minimal work done WITHOUT the package)",
    problems,
  )
  getText(
    get(get(endToEnd, "withPackage"), "description"),
    "endToEnd.withPackage.description (the same work routed THROUGH the package)",
    problems,
  )
  for (const side of ["baseline", "withPackage"]) {
    validateRunnable(get(endToEnd, side), `endToEnd.${side}`, problems)
  }
  validateVariables(get(endToEnd, "variables"), "endToEnd", problems)

  const notBenchmarked = get(suite, "notBenchmarked")
  if (notBenchmarked !== undefined) {
    if (
      notBenchmarked === null ||
      typeof notBenchmarked !== "object" ||
      Array.isArray(notBenchmarked)
    ) {
      problems.push(
        "notBenchmarked must map each public function it leaves out to the reason. Write a reason for each function.",
      )
    } else {
      for (const [name, reason] of Object.entries(notBenchmarked)) {
        getText(reason, `notBenchmarked.${name} (why it has no benchmark)`, problems)
      }
    }
  }

  const seen = new Set()
  const functions = get(suite, "functions") ?? []
  if (functions.length === 0)
    problems.push("functions must list at least one benchmarked function. Add a function.")
  functions.forEach((benchmark, index) => {
    const id = get(benchmark, "id")
    const at = `functions[${String(index)}]${id ? ` (${id})` : ""}`
    validateBenchmark(benchmark, at, problems, { needsId: true, unit })
    if (seen.has(id)) problems.push(`${at}.id is duplicated. Give each function its own id.`)
    seen.add(id)
    if (get(benchmark, "inEndToEnd") !== undefined) {
      getText(
        benchmark.inEndToEnd.description,
        `${at}.inEndToEnd.description (how the end-to-end run calls it)`,
        problems,
        10,
      )
      const calls = benchmark.inEndToEnd.callsPerOperation
      if (typeof calls !== "number" && typeof calls !== "function") {
        problems.push(
          `${at}.inEndToEnd.callsPerOperation must be a number or a function of n. Set it to a number or a function.`,
        )
      }
      // A function measured on its own includes everything it calls. When one benchmarked function
      // calls another that is also attributed, naming it here lets the report subtract the nested time
      // instead of counting it twice.
      const includes = benchmark.inEndToEnd.includes
      if (includes !== undefined) {
        if (!Array.isArray(includes) || includes.some((id) => typeof id !== "string")) {
          problems.push(
            `${at}.inEndToEnd.includes must be a list of function ids. Set it to a list of ids.`,
          )
        } else {
          for (const id of includes) {
            if (id === benchmark.id)
              problems.push(
                `${at}.inEndToEnd.includes cannot list itself. Remove its own id from the list.`,
              )
            else if (!functions.some((other) => get(other, "id") === id)) {
              problems.push(
                `${at}.inEndToEnd.includes names "${id}", which is not a function in this suite. Fix the id or add that function.`,
              )
            }
          }
        }
      }
    }
  })

  if (problems.length > 0) throw new SuiteDefinitionError(problems)

  return Object.freeze({
    ...suite,
    endToEnd: {
      ...suite.endToEnd,
      baseline: normalizeRunnable(suite.endToEnd.baseline),
      withPackage: normalizeRunnable(suite.endToEnd.withPackage),
    },
    functions: functions.map(normalizeRunnable),
    tiers,
    workload: Object.freeze({ ...suite.workload, typicalN }),
  })
}
