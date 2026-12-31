// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Finds every suppression comment in a repository: each place a source file tells a tool not to
// enforce one of its rules. The tools are ESLint, TypeScript, Stryker, V8/c8/Istanbul coverage,
// jscpd, Prettier, markdownlint and secretlint.
//
// A suppression is an exception to the standard written as a comment. A comment is the weakest
// place for one: nothing reads it back, nothing notices when it stops being true, and nothing
// counts them. This is the "read it back" half. It reports each suppression with the tool it
// silences, the rule, where it is, and the reason it gives. The `Suppressions` check
// (checks/suppressions.ts) holds each to the policy, and the whole list is the check's evidence. A
// suppression with no reason of the required length, or one that names no rule, fails the check
// unless `.repo-contract/exceptions/suppressions.json` holds a complete record
// `suppression:<domain>:<rule>:<file>:<anchor>`.
//
// The files are those git tracks or would track, or a directory walk outside a repository.
// Generated, vendored and scaffolded trees (`node_modules/`, `dist/`, `docs/api/`, `template/`,
// fixtures, ...) are left out. Comments are found by parsing each file with the package's own
// TypeScript scanner, not by searching text. So a string or a doc example that mentions
// `eslint-disable` is never counted. An id is anchored to the directive and the code it covers, not
// to a line number. An edit elsewhere in the file therefore leaves a record valid.

import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs"
import { createRequire } from "node:module"
import path from "node:path"
import { STRYKER_SANDBOX } from "./stryker-sandbox.mjs"

/** The tools whose suppressions are governed. */
export const DOMAINS = [
  "eslint",
  "typescript",
  "stryker",
  "coverage",
  "jscpd",
  "prettier",
  "markdownlint",
  "secretlint",
]

const SOURCE_EXTENSIONS = new Set([".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"])
const MARKDOWN_EXTENSIONS = new Set([".md", ".markdown"])

/** Generated, vendored or scaffolded trees that are not this repository's own source. */
const EXCLUDED_PREFIXES = [
  "node_modules/",
  "dist/",
  "build/",
  "coverage/",
  "reports/",
  "docs/api/",
  "docs/api-report/",
  "template/",
]
const EXCLUDED_SEGMENTS = ["/node_modules/", "/fixtures/", "/dist/"]

/** How many characters of words a reason needs to count as one. */
export const MIN_REASON_LENGTH = 15
/** The same, for a reason given as the comment block above a directive that cannot carry one itself. */
export const MIN_BLOCK_REASON_LENGTH = 30

/**
 * @typedef {object} Suppression
 * @property {string} id - `suppression:<domain>:<rule>:<file>:<anchor: the SHA-256 of the directive and the code it covers, all 64 hex characters>`, anchored to the directive and the code it covers, not to a line number.
 * @property {string} domain
 * @property {string} rule - what is silenced; `*` for a blanket suppression with no rule named.
 * @property {string} directive - the comment's directive keyword, e.g. `eslint-disable-next-line`.
 * @property {string} file
 * @property {number} line - 1-indexed; informational only (the id does not depend on it).
 * @property {string} reason - the reason given on the directive itself; may be empty.
 * @property {string} blockReason - the contiguous comment block directly above it, when the directive carries none.
 * @property {boolean} blanket - it names no rule, or it is a form the standard never allows (`@ts-ignore`, `@ts-nocheck`).
 * @property {boolean} documented - it gives a reason, on the directive or in the comment block above.
 * @property {boolean} closing - it ends a region opened earlier (`stop`, `end`, `enable`, `restore`); counted for pairing, never for policy.
 */

/**
 * @param {string} text
 * @returns {string} the text, whitespace collapsed.
 */
function squash(text) {
  return text.replace(/\s+/g, " ").trim()
}

/**
 * Splits `rules -- reason` / `rules: reason` into its two halves.
 * @param {string} rest - what follows the directive keyword.
 * @param {boolean} colonSeparates - whether `:` also ends the rule list (Stryker's convention).
 * @returns {{ rules: string[], reason: string }}
 */
function splitRulesAndReason(rest, colonSeparates) {
  const flat = squash(rest)
  // The earliest separator wins: a leading `-- `, then ` -- `, then (Stryker only) a colon.
  const [cut, skip] = flat.startsWith("-- ")
    ? [0, 3]
    : ([
        [flat.indexOf(" -- "), 4],
        [colonSeparates ? flat.indexOf(":") : -1, 1],
      ]
        .filter(([at]) => at !== -1)
        .sort((a, b) => a[0] - b[0])[0] ?? [-1, 0])
  const head = cut === -1 ? flat : flat.slice(0, cut)
  const reason = cut === -1 ? "" : flat.slice(cut + skip).trim()
  const rules = head.match(/[^,\s]+/g) ?? []
  return { rules, reason }
}

/**
 * Parses one comment's body (delimiters removed) into the suppressions it contains.
 * @param {string} body - the comment text.
 * @param {"line" | "block"} kind
 * @returns {{ domain: string, directive: string, rules: string[], reason: string, blanket: boolean, closing: boolean }[]}
 */
export function parseDirective(body, kind) {
  // A block comment's lines may carry a leading `*`; the directive is the first thing in the comment.
  return parseText((kind === "block" ? body.replace(/^\s*\*+/, "") : body).replace(/^\s+/, ""))
}

/**
 * @param {string} text - a comment's text, delimiters and leading whitespace removed.
 * @returns {ReturnType<typeof parseDirective>}
 */
function parseText(text) {
  /** @type {RegExpExecArray | null} */
  let m

  if ((m = /^eslint-(disable-next-line|disable-line|disable|enable)\b([\s\S]*)/.exec(text))) {
    const directive = `eslint-${m[1]}`
    const { rules, reason } = splitRulesAndReason(m[2], false)
    return [
      {
        domain: "eslint",
        directive,
        rules,
        reason,
        blanket: m[1] !== "enable" && rules.length === 0,
        closing: m[1] === "enable",
      },
    ]
  }

  if ((m = /^@ts-(expect-error|ignore|nocheck)\b([\s\S]*)/.exec(text))) {
    return [
      {
        domain: "typescript",
        directive: `@ts-${m[1]}`,
        rules: [`ts-${m[1]}`],
        reason: squash(m[2]).replace(/^(--|:)\s*/, ""),
        // `@ts-ignore` goes quiet when the error goes away and `@ts-nocheck` silences a whole file:
        // neither says what it excuses. `@ts-expect-error` fails the build once it stops being needed.
        blanket: m[1] !== "expect-error",
        closing: false,
      },
    ]
  }

  if ((m = /^Stryker\s+(disable|restore)\b([\s\S]*)/.exec(text))) {
    const restore = m[1] === "restore"
    let rest = squash(m[2])
    let directive = `Stryker ${m[1]}`
    const nextLine = /^next-line\b\s*/.exec(rest)
    if (nextLine) {
      directive += " next-line"
      rest = rest.slice(nextLine[0].length)
    }
    const { rules, reason } = splitRulesAndReason(rest, true)
    return [{ domain: "stryker", directive, rules, reason, blanket: false, closing: restore }]
  }

  if ((m = /^(v8|c8|istanbul)\s+ignore\s+(next|start|stop|file|if|else)\b([\s\S]*)/.exec(text))) {
    const { reason } = splitRulesAndReason(m[3], false)
    return [
      {
        domain: "coverage",
        directive: `${m[1]} ignore ${m[2]}`,
        rules: [m[1]],
        reason,
        blanket: false,
        closing: m[2] === "stop",
      },
    ]
  }

  if ((m = /^jscpd:ignore-(start|end)\b([\s\S]*)/.exec(text))) {
    const { reason } = splitRulesAndReason(m[2], false)
    return [
      {
        domain: "jscpd",
        directive: `jscpd:ignore-${m[1]}`,
        rules: ["duplication"],
        reason,
        blanket: false,
        closing: m[1] === "end",
      },
    ]
  }

  if ((m = /^prettier-ignore\b([\s\S]*)/.exec(text))) {
    return [
      {
        domain: "prettier",
        directive: "prettier-ignore",
        rules: ["format"],
        reason: squash(m[1]).replace(/^(--|:)\s*/, ""),
        blanket: false,
        closing: false,
      },
    ]
  }

  if ((m = /^secretlint-(disable-next-line|disable-line|disable|enable)\b([\s\S]*)/.exec(text))) {
    const { rules, reason } = splitRulesAndReason(m[2], false)
    return [
      {
        domain: "secretlint",
        directive: `secretlint-${m[1]}`,
        rules,
        reason,
        blanket: m[1] !== "enable" && rules.length === 0,
        closing: m[1] === "enable",
      },
    ]
  }

  return []
}

/**
 * Pulls markdownlint directives out of a Markdown file's HTML comments.
 * @param {string} text
 * @returns {{ line: number, body: string }[]}
 */
function getMarkdownComments(text) {
  const found = []
  const pattern = /<!--([\s\S]*?)-->/g
  let m
  while ((m = pattern.exec(text)) !== null) {
    const line = text.slice(0, m.index).split("\n").length
    found.push({ line, body: m[1] })
  }
  return found
}

/**
 * @param {string} body
 * @returns {{ domain: string, directive: string, rules: string[], reason: string, blanket: boolean, closing: boolean }[]}
 */
function parseMarkdownDirective(body) {
  const text = body.trim()
  const m =
    /^markdownlint-(disable-next-line|disable-line|disable-file|disable|enable-file|enable|capture|restore|configure-file)\b([\s\S]*)/.exec(
      text,
    )
  if (!m) return []
  if (m[1] === "capture" || m[1] === "restore" || m[1] === "configure-file") return []
  const { rules, reason } = splitRulesAndReason(m[2], false)
  const closing = m[1] === "enable" || m[1] === "enable-file"
  return [
    {
      domain: "markdownlint",
      directive: `markdownlint-${m[1]}`,
      rules,
      reason,
      blanket: !closing && rules.length === 0,
      closing,
    },
  ]
}

/**
 * What a multi-line comment says on the lines after the one that holds its directive: where a reason
 * continued below the directive is written.
 * @param {string} body - the comment text, delimiters removed.
 * @returns {string}
 */
function getLinesAfterDirective(body) {
  const lead = body.slice(0, body.search(/[^\s*]/))
  const directiveLine = lead.split("\n").length - 1
  return body
    .split("\n")
    .slice(directiveLine + 1)
    .join("\n")
}

/** @param {string} value @returns {string} */
function hash(value) {
  return createHash("sha256").update(value).digest("hex")
}

/**
 * @param {string} rest - a trimmed comment line after its opening mark.
 * @returns {string} its text: a closing `*\/` or `-->` cut.
 */
function getCommentText(rest) {
  if (rest.endsWith("*/")) return rest.slice(0, -2)
  return rest.endsWith("-->") ? rest.slice(0, -3) : rest
}

/**
 * The words of the contiguous line- or block-comment lines directly above `index`, directives
 * excluded -- where the reason for a directive that cannot hold one itself (a `// Stryker disable`
 * whose text sits above it) is written.
 * @param {string[]} lines
 * @param {number} index - 0-indexed line of the directive.
 * @returns {string}
 */
function blockReasonAbove(lines, index) {
  const collected = []
  for (let i = index - 1; i >= 0; i -= 1) {
    const trimmed = lines[i].trim()
    // The comment mark is matched alone and the rest cut in code, so each line is read in linear time.
    const mark = /^(?:\/\/+|\/\*+|\*+\/?|<!--)/.exec(trimmed)
    if (mark === null) break
    const content = getCommentText(trimmed.slice(mark[0].length))
    if (parseText(content.trimStart()).length > 0) break
    collected.unshift(content)
  }
  return squash(collected.join(" "))
}

/**
 * @param {string} file - repo-relative path, for ids.
 * @param {string} text - the file content.
 * @param {typeof import("typescript")} ts
 * @returns {Suppression[]}
 */
export function scanSource(file, text, ts) {
  const lines = text.split("\n")
  // TypeScript picks the script kind (TS, TSX, JS, JSX) from the file name.
  const sourceFile = ts.createSourceFile(file, text, ts.ScriptTarget.Latest)
  const seen = new Set()
  /** @type {{ pos: number, end: number, kind: "line" | "block" }[]} */
  const ranges = []
  const collect = (list) => {
    for (const range of list ?? []) {
      if (seen.has(range.pos)) continue
      seen.add(range.pos)
      ranges.push({
        pos: range.pos,
        end: range.end,
        kind: range.kind === ts.SyntaxKind.SingleLineCommentTrivia ? "line" : "block",
      })
    }
  }
  // Every token, punctuation included (`getChildren`, unlike `forEachChild`). A comment on the same
  // line as the token before it is that token's TRAILING comment. A token such as the `{` of a JSX
  // expression is not a node of its own.
  const visit = (node) => {
    collect(ts.getLeadingCommentRanges(text, node.getFullStart()))
    collect(ts.getTrailingCommentRanges(text, node.getEnd()))
    for (const child of node.getChildren(sourceFile)) visit(child)
  }
  visit(sourceFile)
  /** @type {Suppression[]} */
  const found = []
  for (const range of ranges.sort((a, b) => a.pos - b.pos)) {
    const raw = text.slice(range.pos, range.end)
    // Past the opening slashes, or the opening `/*` and the closing `*/`; parseDirective strips a block's leading stars.
    const body =
      range.kind === "line"
        ? raw.slice(raw.search(/[^/]/))
        : (raw.endsWith("*/") ? raw.slice(2, -2) : raw.slice(2)).replace(/\*+$/, "")
    const line = sourceFile.getLineAndCharacterOfPosition(range.pos).line
    for (const directive of parseDirective(body, range.kind)) {
      found.push(getToSuppression(file, lines, line, directive, getLinesAfterDirective(body)))
    }
  }
  return found
}

/**
 * @param {string} file
 * @param {string} text
 * @returns {Suppression[]}
 */
export function scanMarkdown(file, text) {
  const lines = text.split("\n")
  const found = []
  for (const { line, body } of getMarkdownComments(text)) {
    for (const directive of parseMarkdownDirective(body)) {
      found.push(
        getToSuppression(file, lines, line - 1, directive, getLinesAfterDirective(body), false),
      )
    }
  }
  return found
}

/**
 * @param {string} file
 * @param {string[]} lines
 * @param {number} line - 0-indexed.
 * @param {ReturnType<typeof parseDirective>[number]} directive
 * @param {string | undefined} blockBody - the lines of a block comment after the directive's own, which may hold the reason.
 * @param {boolean} [allowBlockReason] - whether the comment block above may supply the reason (not in Markdown, where the only comments are HTML directives).
 * @returns {Suppression}
 */
function getToSuppression(file, lines, line, directive, blockBody, allowBlockReason = true) {
  const rule = directive.rules.length > 0 ? directive.rules.join(",") : "*"
  // A multi-line block comment can put its reason on the lines after the directive.
  let reason = directive.reason
  if (reason === "") {
    reason = squash(blockBody.replace(/\*/g, " "))
  }
  const blockReason = reason === "" && allowBlockReason ? blockReasonAbove(lines, line) : ""
  const documented =
    reason.length >= MIN_REASON_LENGTH ||
    (directive.closing === false && blockReason.length >= MIN_BLOCK_REASON_LENGTH)
  // The code the directive covers anchors the id: the next non-comment line for a `next-line`/`next`
  // form, the line itself otherwise. Edits elsewhere in the file leave the id alone.
  const covered = directive.directive.includes("next")
    ? (lines.slice(line + 1).find((l) => l.trim() !== "" && !/^\s*(\/\/|\/\*|\*)/.test(l)) ?? "")
    : lines[line]
  const anchor = hash(`${directive.directive}|${rule}|${squash(covered)}`)
  return {
    id: `suppression:${directive.domain}:${rule}:${file}:${anchor}`,
    domain: directive.domain,
    rule,
    directive: directive.directive,
    file,
    line: line + 1,
    reason,
    blockReason,
    blanket: directive.blanket,
    documented,
    closing: directive.closing,
  }
}

/**
 * Every file the repository tracks (or would track) that can hold a suppression.
 * @param {string} cwd
 * @returns {string[]} repo-relative, forward-slash paths.
 */
export function listScannableFiles(cwd) {
  let files
  try {
    files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], {
      cwd,
      encoding: "utf8",
      maxBuffer: Infinity,
      // Stryker disable next-line ArrayDeclaration, StringLiteral: only keeps git's "not a repository" message off the terminal; nothing observable changes
      stdio: ["ignore", "pipe", "ignore"],
    }).split("\n")
  } catch {
    files = walk(cwd, "")
  }
  return files
    .map((f) => f.split(path.sep).join("/"))
    .filter((f) => {
      const ext = path.extname(f)
      if (!SOURCE_EXTENSIONS.has(ext) && !MARKDOWN_EXTENSIONS.has(ext)) return false
      if (EXCLUDED_PREFIXES.some((p) => f.startsWith(p)) || STRYKER_SANDBOX.test(f)) return false
      if (EXCLUDED_SEGMENTS.some((s) => `/${f}`.includes(s))) return false
      return existsSync(path.join(cwd, f))
    })
    .sort()
}

/** @param {string} root @param {string} rel @returns {string[]} */
function walk(root, rel) {
  return readdirSync(path.join(root, rel)).flatMap((entry) => {
    // Skipping these is only a saving: the exclusion filter in listScannableFiles drops node_modules anyway.
    // Stryker disable next-line ConditionalExpression, StringLiteral, ArrayDeclaration: a pure optimisation, as the line above says (.git is covered by a test); a stray string in the result would be dropped by the extension filter
    if (entry === "node_modules" || entry === ".git") return []
    const next = path.posix.join(rel, entry)
    return statSync(path.join(root, next)).isDirectory() ? walk(root, next) : [next]
  })
}

/**
 * Scans a whole repository.
 * @param {string} cwd
 * @param {typeof import("typescript")} [tsOverride]
 * @returns {{ files: number, suppressions: Suppression[] }}
 */
export function scanRepository(cwd, tsOverride) {
  const ts = tsOverride ?? createRequire(path.join(cwd, "package.json"))("typescript")
  const files = listScannableFiles(cwd)
  const suppressions = []
  for (const file of files) {
    const text = readFileSync(path.join(cwd, file), "utf8")
    suppressions.push(
      ...(MARKDOWN_EXTENSIONS.has(path.extname(file))
        ? scanMarkdown(file, text)
        : scanSource(file, text, ts)),
    )
  }
  return { files: files.length, suppressions }
}
