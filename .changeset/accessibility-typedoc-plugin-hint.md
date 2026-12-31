---
"@maverickcer/internal-package-contract": patch
---

`Accessibility`: when TypeDoc's search box has no label, the failure says the bundled plugin probably did not run. A
`plugin` list in a package's `typedoc.json` replaces the bundled one. To move: run
`npm run contract -- --checks TypeDocConfig` to see which list drops the plugin, then add
`@maverickcer/internal-package-contract/config/typedoc-a11y-search-label` to it.
