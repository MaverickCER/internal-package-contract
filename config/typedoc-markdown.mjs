// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// TypeDoc options for the Markdown API report (`typedoc.markdown.json` extends them). TypeDoc replaces a `plugin`
// list rather than adding to it, so these options keep the plugins the package's typedoc.json loads, its own and the
// bundled ones, and add typedoc-plugin-markdown last (./typedoc-chain.mjs). TypeDoc reads this file in the folder it
// runs in, the package's root, as it reads typedoc.json there. The list is worked out when TypeDoc reads `plugin`,
// not when the file loads, so importing it anywhere succeeds and a TypeDoc run with no typedoc.json fails with what to
// do.
import path from "node:path"
import { MARKDOWN_OPTIONS, getMarkdownOptions } from "./typedoc-chain.mjs"

const OPTIONS = { ...MARKDOWN_OPTIONS }
Object.defineProperty(OPTIONS, "plugin", {
  enumerable: true,
  get: () => getMarkdownOptions(path.join(process.cwd(), "typedoc.json")).plugin,
})

export default OPTIONS
