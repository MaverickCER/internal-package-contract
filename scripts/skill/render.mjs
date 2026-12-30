// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// An agent skill as two files. One is a short operating manual an agent loads whole. The other is a reference
// of every public signature, loaded only when one is needed. The manual says what the package is for, shows
// one example that works, states what the types cannot, and says how to check the result. Everything longer
// is a link, so the cost of loading it stays small however large the package is. The word budget is
// `DEFAULT_BUDGET` unless docs/skill.json sets one, up to `MAXIMUM_BUDGET`. Pure: what goes in is read
// elsewhere (facts.mjs).

/** How many words the manual may have before it stops being cheap to load. */
export const DEFAULT_BUDGET = 600
/** The largest budget a package may set for itself. */
export const MAXIMUM_BUDGET = 1000

const LONGEST_PURPOSE = 80

/** @param {string} name @returns {string} the package's name without its scope. */
export const getShortName = (name) => name.replace(/^@[^/]+\//, "")

/** @param {string} name @returns {string} where the skill's files live in the package. */
export const getSkillFolder = (name) => `skills/${getShortName(name)}`

/** @param {string} text @returns {number} how many words it has. */
export const getWordsOf = (text) => (text.match(/\S+/g) ?? []).length

/**
 * @param {string} text - what goes in one table cell.
 * @returns {string} it on one line, shortened to the cell's length: cut after a whole word, never inside a code span,
 *   so what is left is still Markdown that reads.
 */
export const getCell = (text) => {
  const flat = text.replace(/\s+/g, " ").trim()
  if (flat.length <= LONGEST_PURPOSE) return flat.replaceAll("|", "\\|")
  const head = flat.slice(0, LONGEST_PURPOSE - 1)
  // An even number of pieces means an odd number of backticks: the cut is inside a code span, so drop the span.
  const insideCode = head.split("`").length % 2 === 0
  const space = head.lastIndexOf(" ")
  const whole = insideCode
    ? head.slice(0, head.lastIndexOf("`"))
    : space === -1
      ? head
      : head.slice(0, space)
  return `${whole.replace(/[,;:\s-]+$/, "").replaceAll("|", "\\|")}…`
}

/**
 * @param {string} text - what the author wrote for one table cell.
 * @returns {string} it on one line with its pipes escaped, whole: the author's words are never cut.
 */
export const getWhole = (text) => text.replace(/\s+/g, " ").trim().replaceAll("|", "\\|")

/**
 * @param {string} repository - the repository's address.
 * @param {string} file - a path in it.
 * @param {boolean} [folder] - whether the path is a folder, which GitHub shows under `tree/`, not `blob/`.
 * @returns {string} the address of the file or folder on the default branch.
 */
export const linkTo = (repository, file, folder = false) =>
  `${repository}/${folder ? "tree" : "blob"}/main/${file}`

/**
 * @param {string} repository - the repository's address.
 * @param {string} name - the package's name.
 * @returns {string} the address to give an agent: the manual as plain text.
 */
export function getRawLink(repository, name) {
  const match = /^https:\/\/github\.com\/([^/]+)\/([^/]+)$/.exec(repository)
  return match === null
    ? linkTo(repository, `${getSkillFolder(name)}/SKILL.md`)
    : `https://raw.githubusercontent.com/${String(match[1])}/${String(match[2])}/main/${getSkillFolder(name)}/SKILL.md`
}

/**
 * @param {any} facts - see facts.mjs.
 * @param {{ code: string, file: string, language: string } | undefined} example - the example, read from its file.
 * @returns {string} the manual.
 */
export function renderSkill(facts, example) {
  const skill = facts.skill ?? {}
  const name = getShortName(facts.name)
  const fence = "```"
  const lines = [
    "---",
    // A JSON string is a YAML double-quoted scalar, so a value that starts with @ or a quote, or holds ": ", " #"
    // or a newline, reads back exactly as written. A plain scalar breaks on each of those.
    `name: ${JSON.stringify(name)}`,
    `description: ${JSON.stringify(String(skill.when ?? `Use when working with ${facts.name}: ${facts.description}`))}`,
    "---",
    "",
    `# ${facts.name}`,
    "",
    String(skill.purpose ?? facts.description),
    "",
  ]
  if (skill.notFor !== undefined) lines.push(`Not for: ${String(skill.notFor)}`, "")
  if (example !== undefined) {
    lines.push(
      "## Use it",
      "",
      `${fence}${example.language}`,
      example.code,
      fence,
      "",
      `From \`${example.file}\`.`,
      "",
    )
  }
  const said = skill.imports ?? {}
  /** The words for an import: the author's own when given, whole; otherwise the entry point's purpose, shortened. */
  const getForEntry = (/** @type {{ specifier: string, purpose: string }} */ entry) =>
    Object.hasOwn(said, entry.specifier) ? getWhole(said[entry.specifier]) : getCell(entry.purpose)
  const entries = facts.entries.filter(
    (/** @type {{ specifier: string, purpose: string }} */ entry) =>
      entry.purpose !== "" || Object.hasOwn(said, entry.specifier),
  )
  if (entries.length > 0) {
    lines.push(
      "## Import from",
      "",
      "| Import | For |",
      "| --- | --- |",
      ...entries.map(
        (/** @type {{ specifier: string, purpose: string }} */ entry) =>
          `| \`${entry.specifier}\` | ${getForEntry(entry)} |`,
      ),
      "",
    )
  }
  /** @type {[string, string[] | undefined][]} */
  const lists = [
    ["Rules", skill.rules],
    ["Rely on", skill.behavior],
  ]
  for (const [heading, items] of lists) {
    if (items !== undefined && items.length > 0) {
      lines.push(`## ${heading}`, "", ...items.map((/** @type {string} */ item) => `- ${item}`), "")
    }
  }
  if (skill.mistakes !== undefined && skill.mistakes.length > 0) {
    lines.push(
      "## Common mistakes",
      "",
      "| Instead of | Do this |",
      "| --- | --- |",
      ...skill.mistakes.map(
        (/** @type {{ wrong: string, right: string }} */ row) =>
          `| ${getWhole(row.wrong)} | ${getWhole(row.right)} |`,
      ),
      "",
    )
  }
  const verify = skill.verify ?? []
  lines.push(
    "## Verify",
    "",
    ...(verify.length > 0
      ? verify.map(
          (/** @type {string} */ command, /** @type {number} */ index) =>
            `${String(index + 1)}. ${command}`,
        )
      : ["1. Run the project's type check and tests."]),
    "",
    "Report any check you could not run, and any assumption you made.",
    "",
    ...(skill.next === undefined || skill.next.length === 0
      ? []
      : [
          "## Next",
          "",
          ...skill.next.map(
            (/** @type {{ skill: string, when: string }} */ row) =>
              `- Load the \`${row.skill}\` skill when ${row.when}`,
          ),
          "",
        ]),
    "## Go deeper",
    "",
    ...(skill.references ?? []).map(
      (/** @type {{ when: string, path: string, folder?: boolean }} */ reference) =>
        `- [${reference.when}](${linkTo(facts.repository, reference.path, reference.folder === true)})`,
    ),
    `- [Every public signature](${linkTo(facts.repository, `${getSkillFolder(facts.name)}/references/api.md`)})`,
    "",
    "## Authority",
    "",
    `Target \`${facts.name}@${facts.version}\`. The installed package's exports and type declarations are the API: use only what they declare. Its tests and examples establish its behaviour. When this skill and the code disagree, report the disagreement before acting on either.`,
    "",
  )
  return lines.join("\n")
}

/**
 * `text` as a Markdown code span. The fence is one backtick longer than the longest run inside, and a text that starts
 * or ends with a backtick gets one space each side, so a template-literal type such as `` `custom:${string}` `` stays
 * one span (CommonMark 6.1).
 * @param {string} text
 * @returns {string}
 */
export function getCodeSpan(text) {
  const longest = Math.max(0, ...[...text.matchAll(/`+/gu)].map((run) => run[0].length))
  const fence = "`".repeat(longest + 1)
  const pad = text.startsWith("`") || text.endsWith("`") ? " " : ""
  return `${fence}${pad}${text}${pad}${fence}`
}

/**
 * @param {any} facts - see facts.mjs.
 * @returns {string} every public signature, by entry point.
 */
export function renderApi(facts) {
  const lines = [
    `# ${facts.name} public API`,
    "",
    `Every export a consumer can import, by entry point, for version ${facts.version}. Generated from the package's committed API baselines; the type declarations in the installed package are the authority.`,
    "",
  ]
  for (const entry of facts.entries.filter(
    (/** @type {{ api: unknown[] }} */ candidate) => candidate.api.length > 0,
  )) {
    // A plain heading: TypeDoc gives a code-span heading the id "_", so a #link to it would differ from GitHub's.
    lines.push(`## ${entry.specifier}`, "")
    for (const member of entry.api) {
      lines.push(
        `- ${getCodeSpan(member.name)} (${member.kind.toLowerCase()}${member.tag === "Public" ? "" : `, ${member.tag.toLowerCase()}`}): ${getCodeSpan(member.signature)}`,
      )
    }
    lines.push("")
  }
  return lines.join("\n")
}
