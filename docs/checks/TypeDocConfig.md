<!-- GENERATED FILE -- do not edit by hand. Run `npm run docs:checks` to regenerate. -->

# TypeDocConfig

For a maintainer whose `contract` run reports `TypeDocConfig` and wants to know what it reads and why it fails.

The API site keeps what the standard adds to TypeDoc.

## Reads

Every TypeDoc JSON configuration a build of the package can use: each `typedoc*.json` or `typedoc*.jsonc` at the root or under `.config/` (`typedoc.json`, `typedoc.markdown.json` and the like), and each file a package.json script passes with `--options`. Each is followed through every file it `extends`, as TypeDoc follows them, through `scripts/check-typedoc-config.mjs`, and judged on its own. A list option replaces the list it extends, so the effective `plugin`, `blockTags` and `excludeInternal` are those of the last file that sets them.

## Fails when

Fails when any configuration's effective `plugin` list does not load `typedoc-a11y-search-label` (the search box's accessible name), `typedoc-a11y-landmarks` (the main landmark, skip links, heading levels and version banner) or `typedoc-legal-notice` (the "This is not legal advice" line after each `@legalConsiderations` block); when the effective `blockTags` leaves out a tag the standard's doc comments use (`@param`, `@returns`, `@example`, `@remarks`, `@defaultValue`, `@deprecated`, `@see`, `@throws`, `@typeParam`, `@error`, `@legalConsiderations`, `@tradeoffs`); when the effective `excludeInternal` is false or no file in the chain sets it (the API site and report then publish exports tagged `@internal`, which a build with `stripInternal` leaves out of the types); when `GUIDE.md`, `SECURITY.md`, `PRIVACY.md`, a `docs/*.md` or a `docs/migrations/*.md` exists and no effective `projectDocuments` glob covers it (TypeDoc resolves each glob against the folder of the file that declares it, so the bundled configuration cannot hold them; the scaffolded `typedoc.json` lists `{GUIDE,SECURITY,PRIVACY}.md` and `docs/{*,migrations/*}.md`); when a project document links by a relative path to an existing file that is not one (TypeDoc copies it to `media/`); when a `tsdoc.json` sits beside the tsconfig a configuration reads (its `tsconfig` option, or the package root), since TypeDoc then replaces `blockTags` with that file's tags and warns, so a build that treats warnings as errors cannot pass (the message names any block tag it defines that the bundled list lacks); when a file is not JSON, extends one that cannot be found or extends itself; and when the options live only in a JavaScript configuration it cannot read. Each message names the file whose list drops the entry. Never warns.

## Passes when

Passes when the package has no TypeDoc configuration.

## Exceptions

None. Extend `@maverickcer/internal-package-contract/config/typedoc`, copy the bundled list into any `plugin` or `blockTags` of your own, and leave `excludeInternal` unset so the bundled `true` holds.

## Runs where

Runs in the consumer `contract` job and in both git hooks.

## Limits and examples

A project document is published at `<site>/api/documents/<file name without extension>.html`.

## Run it alone

```sh
npx internal-package-contract --checks TypeDocConfig
```

**Next:** [Customizing](../customizing.md).
