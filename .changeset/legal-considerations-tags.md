---
"@maverickcer/internal-package-contract": minor
---

Two block tags record what an export means for the data it touches: `@legalConsiderations` (the data, the rules that
commonly apply with the date each was read, the default and why, what changes if you change it) and `@tradeoffs`
(what each setting gains and costs). Each place that shows `@legalConsiderations` shows with it "This is not legal
advice. Check your obligations with a qualified adviser." They reach developers in four places:

- On hover: the generated `documentation` object shows both blocks, one line per bullet, the notice last.
- In `documentation.json`: each export and property has `legalConsiderations` and `tradeoffs` fields of their own,
  apart from `remarks`, and `legalNotice` beside any `legalConsiderations`.
- On the API site: the bundled `config/typedoc` lists both tags in `blockTags`, after TypeDoc's own 42 and `@error`.
  The `typedoc-legal-notice` plugin, in the bundled `plugin` list, ends each `@legalConsiderations` block with the
  notice.
- On the landing page: `site` adds a "Legal considerations" section listing every export and property with either
  block, ending with the notice. A package with neither block gets no such section.

API Extractor keeps both tags in the API model without a `tsdoc.json`, so a package adds none.

`DocComments` (only for packages that export `./documentation.json`) also fails:

- when `docs/surface.json` has no `legalSurface` list (`[]` declares there is none), or the list names something that
  is no public export or `Interface.property`;
- when a listed one has no `@legalConsiderations` or no `@tradeoffs`;
- when a block breaks the format: a line that is not a `-` bullet starting with a label, labels out of order, no "Default
  and why:" line, a rule with no `(read YYYY-MM-DD)` date, more than 8 lines, or a promise word.

`TypeDocConfig`, a standard check, reads every TypeDoc JSON configuration a build can use: each `typedoc*.json` at the
root or under `.config/` (`typedoc.markdown.json` included) and each file a script passes with `--options`. It
follows each through every file it `extends` as TypeDoc does, and judges each on its own. It fails when an
effective `plugin` list leaves out `typedoc-a11y-search-label` or `typedoc-legal-notice`, or the effective `blockTags`
leaves out a tag the standard uses, and it names the file whose list drops it. A package with no TypeDoc
configuration passes.

To move: add `"legalSurface": []` to `docs/surface.json`, then list each export that reads storage, keeps personal
data or sets a retention period, and write its two blocks. A `typedoc.json` with its own `plugin` or `blockTags`
replaces the bundled list: add `@maverickcer/internal-package-contract/config/typedoc-legal-notice` and the two tags to it.
