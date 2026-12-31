// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The contract's report as JUnit XML, for CI systems that render test reports. `renderJunit` is pure.
//
// One testcase per check. A failing check gets a `failure` element. A check that was not run, or could not run
// here, gets `skipped`, unless `--strict` makes the missing evidence fail the run: then it is a `failure`, as it
// is for the exit code. A pass, and a finding that does not block, have no child but carry the rationale in
// `system-out`. Nothing is reported as an `error`: a check's result is a verdict, not a crash of the test runner.

// What XML 1.0 can carry: tab, newline, carriage return, and the ranges below. Anything else, including a
// surrogate that has no partner, would make a consumer's parser refuse the whole file.
const FORBIDDEN =
  /[^\t\n\r\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/gu

/**
 * @param {string} text
 * @param {{ attribute?: boolean }} [options] - an attribute value also writes tab, newline and carriage return as
 * character references, because a parser turns the raw characters into spaces.
 * @returns {string} the text, safe to place in an element or in a double-quoted attribute.
 */
export function escapeXml(text, { attribute = false } = {}) {
  const escaped = text
    .replace(FORBIDDEN, "\ufffd")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    // `>` is escaped everywhere, so `]]>` can never end a CDATA section the consumer opens around the text.
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;")
    // A carriage return is kept as a reference in text too, because a parser folds a raw `\r\n` into `\n`.
    .replace(/\r/g, "&#13;")
  return attribute ? escaped.replace(/\n/g, "&#10;").replace(/\t/g, "&#9;") : escaped
}

/** @param {number} ms @returns {string} seconds with three decimals, as JUnit's `time` is written. */
function getSeconds(ms) {
  return (ms / 1000).toFixed(3)
}

/** @param {string} text @returns {string} the text up to its first line break. */
function getFirstLine(text) {
  return String(text.split("\n", 1)[0])
}

/**
 * @param {{ id: string, class: string, rationale: string, durationMs: number }} check
 * @param {{ strict: boolean, advisory?: readonly string[] }} report
 * @returns {"failure" | "skipped" | undefined} how the check is shown; undefined when it passed.
 */
function getKindOf(check, report) {
  const klass = check.class
  if (klass === "fail") return "failure"
  if (klass === "unexcepted") return report.strict ? "failure" : "skipped"
  if (klass === "not-evaluated" || klass === "unverified" || klass === "skipped") return "skipped"
  return undefined
}

/**
 * @param {{ checks: readonly { id: string, class: string, rationale: string, durationMs: number }[], strict: boolean, advisory?: readonly string[], generatedAt: string, totalDurationMs: number }} report
 * @param {{ title: string }} options - the name of the test suite.
 * @returns {string} the JUnit XML document.
 */
export function renderJunit(report, { title }) {
  const kinds = report.checks.map((check) => getKindOf(check, report))
  const failures = kinds.filter((kind) => kind === "failure").length
  const skipped = kinds.filter((kind) => kind === "skipped").length
  const name = escapeXml(title, { attribute: true })
  const counts = `tests="${String(report.checks.length)}" failures="${String(failures)}" errors="0" skipped="${String(skipped)}" time="${getSeconds(report.totalDurationMs)}"`
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<testsuites name="${name}" ${counts}>`,
    `  <testsuite name="${name}" ${counts} timestamp="${escapeXml(report.generatedAt, { attribute: true })}">`,
  ]
  report.checks.forEach((check, index) => {
    const open = `    <testcase classname="${name}" name="${escapeXml(check.id, { attribute: true })}" time="${getSeconds(check.durationMs)}"`
    const message = escapeXml(getFirstLine(check.rationale), { attribute: true })
    const kind = kinds[index]
    if (kind === "failure") {
      const type = report.advisory?.includes(check.id) ? "advisory" : check.class
      lines.push(
        `${open}>`,
        `      <failure message="${message}" type="${type}">${escapeXml(check.rationale)}</failure>`,
        "    </testcase>",
      )
    } else if (kind === "skipped") {
      lines.push(`${open}>`, `      <skipped message="${message}"/>`, "    </testcase>")
    } else if (check.rationale === "") {
      lines.push(`${open}/>`)
    } else {
      lines.push(
        `${open}>`,
        `      <system-out>${escapeXml(check.rationale)}</system-out>`,
        "    </testcase>",
      )
    }
  })
  lines.push("  </testsuite>", "</testsuites>", "")
  return lines.join("\n")
}
