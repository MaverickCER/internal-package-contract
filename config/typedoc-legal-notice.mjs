// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// TypeDoc plugin: ends every `@legalConsiderations` block with one fixed notice.
//
// The block lists the data an export touches, the rules that commonly apply, its default and what changes if
// you change it. It informs a reader; it does not advise one. The notice says so wherever the block appears,
// so no package has to repeat it in its source, and none can leave it out.
//
// It runs when TypeDoc has resolved every comment, before any page renders, and adds the notice only once.
// Dependency-free (only the `typedoc` peer this plugin runs inside), like typedoc-a11y-search-label.mjs: it
// resolves against the consuming repo's own installed `typedoc`.
import { Converter } from "typedoc"

/**
 * The line that ends every `@legalConsiderations` block in the generated documentation.
 *
 * @remarks
 * A plain string. {@link load} appends it after a blank line, and skips a block whose text already contains
 * it, so a block that quotes the line itself is left as written. The sentence informs a reader; it is not
 * advice.
 * @example
 * ```js
 * import { NOTICE } from "@maverickcer/internal-package-contract/config/typedoc-legal-notice"
 *
 * console.log(NOTICE) // "This is not legal advice. Check your obligations with a qualified adviser."
 * ```
 * @see {@link load}
 */
export const NOTICE = "This is not legal advice. Check your obligations with a qualified adviser."

/**
 * Registers the listener that ends each `@legalConsiderations` block with {@link NOTICE}.
 *
 * @remarks
 * TypeDoc calls `load` when it lists this file under `plugin`. The function adds one listener to the
 * converter's `EVENT_RESOLVE_END` event, which fires once every comment is resolved and before any page
 * renders. The listener visits every reflection in the project and, for each `@legalConsiderations` block
 * tag, appends a text part (`\n\n` plus the notice) unless a part of that tag already contains the notice.
 * So running it twice adds the notice once. It changes the in-memory comments only and writes no file.
 * Importing this module imports `typedoc` from the consuming project's own install, so the import fails
 * with a module-not-found error when `typedoc` is not installed.
 * @param {import("typedoc").Application} app - the TypeDoc application the plugin loads into.
 * @returns {void}
 * @example
 * ```json
 * { "plugin": ["@maverickcer/internal-package-contract/config/typedoc-legal-notice"] }
 * ```
 * @see {@link NOTICE}
 * @see `checks/typedoc-config.ts`, the check that fails when this plugin is missing from the effective
 *   `plugin` list.
 */
export function load(app) {
  app.converter.on(Converter.EVENT_RESOLVE_END, (context) => {
    for (const reflection of Object.values(context.project.reflections))
      for (const tag of reflection.comment?.blockTags ?? []) {
        if (tag.tag !== "@legalConsiderations") continue
        if (tag.content.some((part) => part.text.includes(NOTICE))) continue
        tag.content.push({ kind: "text", text: `\n\n${NOTICE}` })
      }
  })
}
