// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Governed child-process text: a span of a shipped file that is text a child process runs (a `node -e`
// script handed to spawn, a CI runner template that reads GITHUB_ACTIONS). The span reads the
// environment, or names a module, for the process it is handed to, not for the package. A package lists
// each span under "internal-package-contract"."ambientCapabilities"."governedText":
//
//   { "file": "dist/run.js", "lines": [12, 20] | "marker": "runner-script",
//     "capability": "env", "target": "the node -e child started by runChild()", "reason": "..." }
//
// A marker names a pair of comment lines in the shipped file: `ipc-governed:begin <marker>` and
// `ipc-governed:end <marker>`. The scan never skips a governed span: it lists it, with its reason, and
// the check does not count it as scanned clean. A span that no longer holds a read of its capability, or
// that matches no file, is stale and fails.

/** The fewest characters a reason holds once trimmed. */
export const MIN_REASON = 40
const MIN_TARGET = 3
/** Words that put the exception off instead of explaining it. */
const DEFERRING =
  /\b(?:later|todo|tbd|fixme|temporary|temporarily|for now|eventually|someday|soon|at some point|until we|will be (?:fixed|removed|replaced|changed))\b/i
const ENTRY_KEYS = new Set(["file", "lines", "marker", "capability", "target", "reason"])
const BEGIN = "ipc-governed:begin"
const END = "ipc-governed:end"

/**
 * @param {unknown} reason
 * @returns {string | undefined} what is wrong with the reason, or `undefined` when it is acceptable.
 */
export function getReasonProblem(reason) {
  if (typeof reason !== "string" || reason.trim().length < MIN_REASON) {
    return `"reason" must be a sentence of at least ${String(MIN_REASON)} characters saying why this text is not the package's own read.`
  }
  const word = DEFERRING.exec(reason)?.[0]
  return word === undefined
    ? undefined
    : `"reason" must explain the span, not put it off (it says "${word}"). Say why the text is needed as it is.`
}

/**
 * @param {unknown} raw - what the package wrote under `"governedText"`.
 * @param {readonly string[]} capabilities - the capabilities a span may name.
 * @returns {{ entries: object[], problems: string[] }} the entries that are well formed, and what is wrong with the rest.
 */
export function normalizeGoverned(raw, capabilities) {
  const entries = []
  const problems = []
  if (!Array.isArray(raw)) {
    return {
      entries,
      problems: [
        '"ambientCapabilities.governedText" must be a list of entries (file, lines or marker, capability, target, reason).',
      ],
    }
  }
  raw.forEach((entry, index) => {
    const where = `ambientCapabilities.governedText[${String(index)}]`
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
      problems.push(
        `"${where}" must be an object. Write it as { file, lines or marker, capability, target, reason }.`,
      )
      return
    }
    const found = []
    for (const key of Object.keys(entry)) {
      if (!ENTRY_KEYS.has(key))
        found.push(`"${where}.${key}" is not one of ${[...ENTRY_KEYS].join(", ")}.`)
    }
    if (typeof entry.file !== "string" || entry.file.trim() === "") {
      found.push(`"${where}.file" must name a file as the tarball lists it ("dist/run.js").`)
    }
    const hasLines = entry.lines !== undefined
    const hasMarker = entry.marker !== undefined
    if (hasLines === hasMarker) {
      found.push(
        `"${where}" needs exactly one of "lines" ([first, last]) or "marker" (the name in the begin and end comments).`,
      )
    } else if (hasLines) {
      const isRange =
        Array.isArray(entry.lines) &&
        entry.lines.length === 2 &&
        entry.lines.every((line) => Number.isInteger(line) && line >= 1) &&
        entry.lines[0] <= entry.lines[1]
      if (!isRange)
        found.push(
          `"${where}.lines" must be [first, last], two line numbers from 1 with first <= last.`,
        )
    } else if (typeof entry.marker !== "string" || !/^[\w.-]+$/.test(entry.marker)) {
      found.push(`"${where}.marker" must be a name of letters, digits, "_", "-" and ".".`)
    }
    if (!capabilities.includes(entry.capability)) {
      found.push(`"${where}.capability" must be one of ${capabilities.join(", ")}.`)
    }
    if (typeof entry.target !== "string" || entry.target.trim().length < MIN_TARGET) {
      found.push(
        `"${where}.target" must name the process that runs the text ("the node -e child started by runChild").`,
      )
    }
    const reason = getReasonProblem(entry.reason)
    if (reason !== undefined) found.push(`"${where}": ${reason}`)
    if (found.length === 0) entries.push(entry)
    else problems.push(...found)
  })
  return { entries, problems }
}

/**
 * @param {string} line
 * @param {string} tag - the begin or end tag.
 * @param {string} marker - a name of letters, digits, "_", "-" and ".".
 * @returns {boolean} whether the line holds `tag` followed by exactly that name.
 */
function getMentions(line, tag, marker) {
  const at = line.indexOf(`${tag} ${marker}`)
  return at !== -1 && !/[\w.-]/.test(line.charAt(at + tag.length + 1 + marker.length))
}

/**
 * @param {string} text - a shipped file.
 * @param {string} marker - the name in the begin and end comments.
 * @returns {{ spans: [number, number][], problem?: string }} the line ranges between each begin and end comment (the comment lines excluded), and what is wrong with the pairs.
 */
export function getMarkerSpans(text, marker) {
  const spans = []
  let open
  const lines = text.split("\n")
  for (const [index, line] of lines.entries()) {
    const number = index + 1
    if (getMentions(line, BEGIN, marker)) {
      if (open !== undefined)
        return {
          spans,
          problem: `"${BEGIN} ${marker}" at line ${String(number)} opens inside the span begun at line ${String(open - 1)}.`,
        }
      open = number + 1
    } else if (getMentions(line, END, marker)) {
      if (open === undefined)
        return { spans, problem: `"${END} ${marker}" at line ${String(number)} closes no span.` }
      spans.push([open, number - 1])
      open = undefined
    }
  }
  if (open !== undefined)
    return {
      spans,
      problem: `"${BEGIN} ${marker}" at line ${String(open - 1)} has no "${END} ${marker}" after it.`,
    }
  if (spans.length === 0)
    return { spans, problem: `neither "${BEGIN} ${marker}" nor "${END} ${marker}" is in the file.` }
  return { spans }
}

/**
 * @param {object} entry - a well formed entry.
 * @param {string} text - the file's text.
 * @returns {{ spans: [number, number][], problem?: string }} the line ranges the entry covers.
 */
export function getEntrySpans(entry, text) {
  if (entry.marker !== undefined) return getMarkerSpans(text, entry.marker)
  const total = text.split("\n").length
  const [first, last] = entry.lines
  return last > total
    ? {
        spans: [],
        problem: `lines ${String(first)}-${String(last)} reach past the end of the file, which has ${String(total)} lines.`,
      }
    : { spans: [[first, last]] }
}
