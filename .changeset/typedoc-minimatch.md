---
"@maverickcer/internal-package-contract": minor
---

A new TypeDoc plugin, `./config/typedoc-minimatch`, lets TypeDoc 0.28 run with minimatch 11. TypeDoc installs minimatch
10.2.6, which has two moderate advisories no 10.x release fixes (GHSA-c859-jr93-m5j4 and GHSA-g3hv-75wg-m249). The
bundled `./config/typedoc` lists the plugin. To clear the advisories, add `"typedoc": { "minimatch": "^11.0.25" }` to the
`overrides` of your `package.json`. If your `typedoc.json` has a `plugin` list of its own, add the plugin to it first.
