// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// A package's documentation exports (`<package>/documentation.json`, the manifest, and `<package>/documentation`,
// the browsable object built from it) hold every export's docs, so a large package's are large. They exist
// for editors, agents and the dev panel, and a production bundle that never imports them never contains them. This
// rule keeps library source from importing them, so that promise holds by construction. Tests, scripts and dev
// tooling sit outside `src/` and may import them freely.
//
// A rule of its own, not a `no-restricted-imports` entry, for the reason `no-network.mjs` gives: a consumer's own
// `no-restricted-imports` block would replace the baseline's entry without an error.
//
// What it reports, in a file it applies to: importing, re-exporting, `require()`-ing or `import()`-ing
// - a bare specifier whose subpath is exactly `documentation` or `documentation.json` (`data-cap/documentation`,
//   `@scope/pkg/documentation.json`);
// - a relative or absolute path ending in `documentation.json`, the manifest's file name;
// with or without a `?query` or `#hash`. `specifiers.mjs` says which ways of loading and naming a module are read.
// A type-only import brings nothing into a bundle and is allowed. A relative import of the object's built file is
// not caught by name, because a package chooses where that file lives; the bare subpath is how it is reached.

import { createSpecifierListeners } from "./specifiers.mjs"

/** The subpaths a package exports its documentation under. */
export const DOCUMENTATION_SUBPATHS = Object.freeze(["documentation", "documentation.json"])

/**
 * @param {string} raw - an import specifier, with any query or hash.
 * @returns {boolean} whether it names a package's documentation export.
 */
export function getIsDocumentationSpecifier(raw) {
  // A query or hash (`?raw`, `?url`, `#x`) asks a bundler for the same file in another form; it still holds the docs.
  const specifier = raw.replace(/[?#].*/su, "")
  if (specifier.startsWith(".") || specifier.startsWith("/")) {
    return specifier.endsWith("/documentation.json")
  }
  if (specifier.startsWith("node:")) return false
  const parts = specifier.split("/")
  const nameLength = specifier.startsWith("@") ? 2 : 1
  const subpath = parts.slice(nameLength).join("/")
  return DOCUMENTATION_SUBPATHS.includes(subpath)
}

/** @type {import("eslint").Rule.RuleModule} */
export const NO_DOCUMENTATION_IMPORT = {
  meta: {
    type: "problem",
    docs: {
      description:
        "library source never imports a package's documentation export, so a production bundle never carries it",
    },
    schema: [],
    messages: {
      documentation:
        "`{{name}}` is a documentation export, for editors, agents and dev tooling, and library source never imports it: a bundle that did would carry every export's docs. Read it from a test, a script or dev tooling instead.",
    },
  },
  create(context) {
    return createSpecifierListeners(context, (node, name) => {
      if (getIsDocumentationSpecifier(name))
        context.report({ node, messageId: "documentation", data: { name } })
    })
  },
}
