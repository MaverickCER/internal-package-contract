// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * The line that ends every `@legalConsiderations` block in the generated documentation.
 *
 * @remarks
 * A plain string. {@link load} appends it after a blank line, and skips a block whose text already contains
 * it, so a block that quotes the line itself is left as written. The sentence informs a reader; it is not
 * advice.
 * @example
 * ```ts
 * import { NOTICE } from "@maverickcer/internal-package-contract/config/typedoc-legal-notice"
 *
 * console.log(NOTICE) // "This is not legal advice. Check your obligations with a qualified adviser."
 * ```
 * @see {@link load}
 */
export declare const NOTICE: string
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
 * @param app - the TypeDoc application the plugin loads into. Only `converter.on` is used.
 * @returns Nothing.
 * @example
 * ```ts
 * import { NOTICE, load } from "@maverickcer/internal-package-contract/config/typedoc-legal-notice"
 *
 * const handlers: ((context: unknown) => void)[] = []
 * load({ converter: { on: (_event, callback) => void handlers.push(callback) } })
 * const tag = { tag: "@legalConsiderations", content: [{ kind: "text", text: "Stores an IP address." }] }
 * handlers[0]?.({ project: { reflections: { 1: { comment: { blockTags: [tag] } } } } })
 * console.log(tag.content[tag.content.length - 1]?.text === `\n\n${NOTICE}`) // true
 * ```
 * @see {@link NOTICE}
 * @see `checks/typedoc-config.ts`, the check that fails when this plugin is missing from the effective
 *   `plugin` list.
 */
export function load(app: {
  converter: { on(name: string, callback: (context: unknown) => void): void }
}): void
