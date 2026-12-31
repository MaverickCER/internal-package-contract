---
"@maverickcer/internal-package-contract": minor
---

`Licenses` is a check of this package's own, in place of repo-contract's `license` preset, and licensee leaves this
package's dependencies. It reads `package-lock.json` (v2 or v3) and each installed production dependency's `package.json`, and
judges each license by licensee 13's rules with licensee's own data: SPDX expressions, the OSI list, the Blue Oak
Council ratings and the license corrections. A `.licensee.json` keeps its meaning, and a package without one is held
to OSI approval. Without licensee's npm toolchain, a package that installs this one gets no tar 7, the
source of the high advisories `npm audit` showed through licensee. A failure names each dependency, its version and
its license, and says how to approve or replace it.
