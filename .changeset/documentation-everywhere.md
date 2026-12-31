---
"@maverickcer/internal-package-contract": minor
---

A package's documentation reaches developers in three places from its TSDoc, with no extra tool run:

- `generate` writes `documentation.json` when the package exports `./documentation.json`: every public export of
  every entry point with its kind, declaration, summary, parameters, return, examples, `@error` codes, defaults and
  source file, read from the committed API baselines. `generate --check` (the `GeneratedRegions` check) keeps it
  current. An entry whose `exports` target is nested more than 32 levels of conditions deep is left out, so a hostile
  `package.json` cannot exhaust the stack.
- `generate` writes a browsable `documentation` object and its declarations when the package exports
  `./documentation` with `types` and `default`. Each export is a property whose doc comment is the export's own, so
  hovering `documentation["runtime/consent"].createConsent` shows what hovering `createConsent` does.
- The `DocComments` check holds every public export to a summary; every function to an `@param` with text per
  parameter, `@returns` and a fenced `@example`; and every `*Options`, `*Props` and `*Config` property to a summary,
  and an optional one to an `@defaultValue`. No doc text promises what a library cannot (`compliant`, `certified`,
  `military-grade`, `audit-proof`, `100% secure`), outside a negation or quotes. It runs when the package exports
  `./documentation.json`, and passes otherwise.

`generate` refuses an `exports` target for either file that leaves the package (`..`, an absolute path or a
`node_modules` segment), as Node does, and writes nothing. `DocComments` fails on a `package.json` that is not JSON.
It judges two same-named exports of different entries apart when the API model names no source file. The browsable
object's module builds its data with `JSON.parse`, so an export or entry named `__proto__` stays its own key.

To move: add `"./documentation.json"` (and `"./documentation"` with `types` and `default`) to `exports`, run
`internal-package-contract generate`, then fix each comment `DocComments` names.
