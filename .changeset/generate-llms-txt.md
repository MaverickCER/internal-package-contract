---
"@maverickcer/internal-package-contract": minor
---

`generate` writes `llms.txt` for a package that has one: the package name, its description, and each README section
that is a list of links, with full URLs. It follows the llms.txt proposal (version 2.1), a community proposal and not
a standard. `generate --check` prints the lines it would change in a hand-written file. Create an empty `llms.txt` to
turn it on.
