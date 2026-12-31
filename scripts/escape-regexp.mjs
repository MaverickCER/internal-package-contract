// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The one escape for text placed inside a regular expression built at run time: every character that could read as
// pattern syntax is escaped, so the text matches only itself. Node 24, the lowest version package.json allows, ships
// `RegExp.escape`; this module gives the TypeScript sources, whose `lib` predates it, one typed name for it.

/**
 * @param {string} text - text to match literally.
 * @returns {string} the text as a pattern that matches only itself.
 */
export function escapeRegExp(text) {
  return RegExp.escape(text)
}
