// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The browser policies every page this package generates sets in its <head>: a Content-Security-Policy and a referrer
// policy, as <meta> tags, so they hold on any static host. A page's policy refuses everything except its own files and,
// by SHA-256 hash, each inline script and style it holds. A page with no inline script and no script file runs none.
import { createHash } from "node:crypto"

/** @param {string} text @returns {string} the CSP source that allows exactly this inline text. */
function hashSource(text) {
  return `'sha256-${createHash("sha256").update(text).digest("base64")}'`
}

/**
 * @param {{ scripts?: readonly string[], styles?: readonly string[], scriptFiles?: boolean, styleFiles?: boolean }} page -
 *   the exact text of each inline `<script>` and `<style>`, and whether the page loads script or style files of its
 *   own site.
 * @returns {string} the Content-Security-Policy.
 */
export function getContentSecurityPolicy({
  scripts = [],
  styles = [],
  scriptFiles = false,
  styleFiles = false,
}) {
  const getSources = (/** @type {boolean} */ files, /** @type {readonly string[]} */ inline) => {
    const list = [...(files ? ["'self'"] : []), ...inline.map(hashSource)]
    return list.length === 0 ? "'none'" : list.join(" ")
  }
  return `default-src 'none'; script-src ${getSources(scriptFiles, scripts)}; style-src ${getSources(styleFiles, styles)}; img-src 'self'; base-uri 'none'; form-action 'none'; object-src 'none'`
}

/**
 * @param {Parameters<typeof getContentSecurityPolicy>[0]} page - as for {@link getContentSecurityPolicy}.
 * @returns {string} the two `<meta>` tags, for the top of `<head>`, before anything they govern.
 */
export function getPolicyTags(page) {
  return `<meta name="referrer" content="no-referrer" />\n<meta http-equiv="Content-Security-Policy" content="${getContentSecurityPolicy(page)}" />`
}
