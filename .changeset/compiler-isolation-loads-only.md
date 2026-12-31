---
"@maverickcer/internal-package-contract": patch
---

`compiler-isolation` counts a bundled compiler package where client code could load it, not wherever its name
appears. A name in data, such as `name: "@typescript/typescript6"` in a list of bundled dependencies, passes. An
import or require specifier, a dynamic import, or a quoted call argument such as `tryLoad(load, "@typescript/typescript6")`
fails. So does the name anywhere in a client closure that also loads a module by a computed name. `node:module` still
fails wherever it appears. The `./build` entry must load the compiler, not just name it, for the check to count as
proven.
