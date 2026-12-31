<!-- GENERATED FILE -- do not edit by hand. Run `npm run docs:checks` to regenerate. -->

# NoMinify

For a maintainer whose `contract` run reports `NoMinify` and wants to know what it reads and why it fails.

Nothing the package ships is minified, and nothing asks for minification.

## Reads

Every `tsup.config.*` and every package.json script, for a `minify*` option or flag. Also every `.js`, `.cjs` and `.mjs` under `dist/`, for lines that look minified. Both through `scripts/check-no-minify.mjs`. Minified code is a Socket.dev supply-chain alert.

## Fails when

Fails on any request for minification and on any shipped file that looks minified. Never warns.

## Passes when

Passes when `dist/` does not exist and nothing is requested: nothing built ships.

## Exceptions

None, and no configuration. Remove the `minify*` option and rebuild.

## Runs where

Runs in the consumer `contract` job and in both git hooks. It runs after `Build`. IPC's own self-contract leaves it out: this package has no `dist/`.

## Run it alone

```sh
npx internal-package-contract --checks NoMinify
```

**Next:** [Customizing](../customizing.md).
