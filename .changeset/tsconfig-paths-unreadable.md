---
"@maverickcer/internal-package-contract": patch
---

`loadTsconfigPaths` reads a tsconfig as absent only when its `stat` fails with the error's own `ENOENT` or `ENOTDIR`
code. Any other failure, such as `EACCES`, returns a warning that names the file and the code, since a file that
cannot be read is not a missing one. A read failure's warning names the error's code too.
