---
"@maverickcer/internal-package-contract": patch
---

Five commands that crashed or wrote a wrong value on unusual input refuse it or read it correctly:

- `add export` stopped with a TypeError when a comment sat between a configuration key and its list, such as
  `"entry": /* the entries */ ["a"]` in `knip.json`. It reports the list it cannot find and says to move the
  comment.
- The mutation badge script stopped with a TypeError when `--report` or `--out` was the last argument. It exits 2,
  saying the flag needs a path.
- The benchmark page and summary renderers stopped with a stack trace, or read `undefined`, when a flag that takes a
  value was the last argument. They exit 1, naming the flag.
- The changeset generator returned `Minor` or `MAJOR` from a `Changeset: Minor` trailer, which no changeset accepts.
  It returns the bump in lowercase.
