---
"@maverickcer/internal-package-contract": patch
---

`typedoc` (`^0.28.20`) and `typedoc-plugin-markdown` (`^4.13.1`) are now declared as optional peer dependencies. The
bundled TypeDoc plugins (`config/typedoc-*`) run inside the TypeDoc a package installs for its API docs, and those are
the versions they work with. npm does not install an optional peer, so a package that builds no API docs installs
neither. Nothing to move: a package that builds API docs from the template already has both as devDependencies.
