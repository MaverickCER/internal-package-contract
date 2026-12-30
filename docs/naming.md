# Naming

For a maintainer who names a function, constant or option, or who reads a `Naming` finding.

The `Naming` check (standard set) holds every function, constant and parameter list to the rules below. A name that
starts with a verb says what the function does; a SCREAMING_SNAKE_CASE constant stands out from a variable; one
options object reads better than a fourth positional argument. The verbs are in
[`scripts/naming/verbs.txt`](../scripts/naming/verbs.txt), each one a verb in WordNet 3.1.

A package adds its own words, platform names, component types and outside members in package.json:

```json
{
  "internal-package-contract": {
    "naming": {
      "verbs": [{ "name": "issue", "reason": "Tokens are issued, and the functions say so." }],
      "platformNames": [{ "name": "lstat", "source": "https://nodejs.org/api/fs.html" }],
      "componentTypes": [
        { "name": "UiElement", "reason": "React comes from the app; components return this type." }
      ],
      "platformMembers": [
        {
          "owner": "ProcessLike",
          "member": "threadCpuUsage",
          "source": "https://nodejs.org/api/process.html"
        }
      ]
    }
  }
}
```

A `verbs` name must be a verb in WordNet 3.1 ([`scripts/naming/wordnet-verbs.txt`](../scripts/naming/wordnet-verbs.txt)).
A `componentTypes` name must be an interface, type or class the package declares.

A `platformMembers` entry names one member an outside shape fixes, on one owner: an interface, a type alias, or a
class (a declaration or a named class expression), with the https `source` that names it and, optionally, the one
`file` it applies in. It covers that member's name and its parameters, on that owner only: the same name on another
owner, or as a free function, is checked too. A member of a type with no name (in a cast, an inline parameter type
or a nested property type) never matches; name the type (`type X = { ... }`) and add the entry for `X`.

A `platformMembers` entry no member matches fails the check, named, so an entry left behind by a rename is deleted.

## What is a function

- A function declaration.
- A function expression or arrow function held by a variable.
- A class method.
- A class property that holds a function: a function or arrow written as its value, a value whose type can be called
  (`mkdir = makeDirectory`), or a declared function type (`declare render: () => string`). A property holding data
  (`#spec = spec`) is not a function.
- A method signature, or a property signature whose declared type is a function, on an interface or a type literal we
  define, published ones included.

A class member that a type the class `implements` or `extends` declares is judged where that type declares it. In the
package, the declaration is checked once, with its own exemptions, and every implementation follows it. In a
dependency or in TypeScript's own library, the outside code fixes the name and the parameters, so the member passes
(an override of a library class's storage hook needs no entry). When the type does not resolve, the member is judged
by its own name. The scan reads the repository as one TypeScript program for this; nothing is type-checked.

An object literal's member that can be called (a method, an arrow or function, or a value whose type has a call
signature, shorthand included) follows the type its place declares: a variable's or a `satisfies` type, or the
declared parameter of the call it is passed to, followed down the key path of nested objects. A generic parameter is
read through its constraint, not the type the call infers from the object, so a member of `take<T extends Io>(io: T)`'s
argument follows `Io`. Declared in the package, the member is judged at that declaration; declared by a dependency or
TypeScript's library, it passes; when the type does not resolve, or the place declares no type, it is judged by its
own name, and the message says to give the object the outside type, for a PascalCase key (a route's `GET`, a test's
stand-in `Date`) too. Keys that hold data are not name-checked: an outside schema can expect them. Getters, setters
and constructors are not name-checked.

A mapped type whose value is a function (`{ [K in Keys]: () => void }`) makes each of its keys a function member, so
each string key is judged as a member name. The finding is at the key's literal, in the union that declares it,
reported once however many mapped types read it, and the message names that union. Keys from a union a dependency or
TypeScript's library declares pass, and so do `keyof` keys, whose members are judged where they are declared. A mapped
type whose value is data is not checked.

## The rules

1. **Verb first.** The first word of a function's name (the leading lowercase run, after any leading `#`, `_` or `$`) is a
   word in `scripts/naming/verbs.txt`, or in the package's own `"internal-package-contract"."naming"."verbs"`. Only base forms
   are listed: `matchesX` and `includesX` fail (`matchX`, `checkIncludes`, `getIsMatch`). `is` and `has` are not verbs:
   `getIsMobile`, `getHasItems`. `use` covers React hooks. Verbs that read as nouns at the start of many names (`issue`,
   `grant`, `seal`, `advance`) are left to a package's own list. `on`, `off` and `unsubscribe` are not on the list: subscribe
   with `subscribeX`, and return the function that ends the subscription instead of adding an off method. A handler
   a class defines as a property is `handleX` (`handleClick`, `#handleClick`); `onX` is for a prop a caller passes.
2. **Components.** A PascalCase function in a `.tsx` or `.jsx` file is a React component and skips rule 1. In any
   file, `.ts` included, a property signature, variable or const whose declared type is a React component type
   (`ComponentType`, `FC`, `FunctionComponent`, `ExoticComponent`, or a function type returning `ReactNode` or
   `JSX.Element`) may be PascalCase: JSX renders only capitalised identifiers as components. So `Component:
ComponentType<P>` passes in a `.ts` file, and `Helper: () => string` fails. A function with a declared return type
   of `ReactNode` or `JSX.Element` counts the same way. A package that takes React from the app returns its own
   element type: it lists that type in `"internal-package-contract"."naming"."componentTypes"` as `{ "name":
"UiElement", "reason": "..." }`, and a function or function-typed member returning it counts as a component. Each
   listed name must be an interface, type or class the package itself declares; the check fails otherwise. Anywhere
   else a function name is not PascalCase.
3. **Module-level consts.** Every module-level `const` is SCREAMING_SNAKE_CASE, except one that holds a function (rule
   1), a React component (rule 2) or a class. That includes computed bindings in tests (`const ROOT = path.join(...)`)
   and published singletons (`VALIDATORS`). In a `*.stories.*` file, the default export and the named exports typed
   `Meta`, `StoryObj`, `Story` or `StoryFn` keep Storybook's names (`Playground`), so the const and PascalCase rules
   skip them. A destructuring `const { a } = ...` binds names chosen elsewhere and is not
   checked.
4. **Three parameters at most.** A function, method, method signature or function-typed property signature with more
   than three parameters fails: pass one options object. An anonymous function (a callback passed to `it`, `describe`,
   `test`, `map` and the like) has no name, so only this rule applies to it. A member an outside API calls with
   positional arguments takes a `platformMembers` entry, which covers its parameters as well as its name.
5. **Where.** Every TypeScript and JavaScript file git tracks, `examples/`, `scripts/`, `ci/`, `bin/`, tests and
   hand-written declaration files (`.d.ts`, `.d.mts`) included. Fixture folders, `node_modules/`, `dist/`,
   `coverage/`, generated docs, built Storybook (`storybook-static/`, `docs/storybook/`) and the API baselines under `.repo-contract/api-contract/` are not read. A name typed
   only in a JSDoc comment (`@typedef`, `@property`) is not read, since a comment is not code: give a JavaScript
   module whose types name functions a `.d.mts`, and the check reads the names there.

The check catches spelling; a reviewer catches intent. A word that is a verb in the dictionary but a noun in the name
(`noticeMessage`, `recordActivity` meaning "the record") is renamed to a clear verb (`getNoticeMessage`).

## Names a platform calls (built in, not recorded)

| Names                                                                                                                                                          | Called by                                                                                                                                                     | Source                                                                       |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `fetch`                                                                                                                                                        | Workers fetch handler                                                                                                                                         | <https://developers.cloudflare.com/workers/runtime-apis/handlers/fetch/>     |
| `scheduled`                                                                                                                                                    | Workers cron handler                                                                                                                                          | <https://developers.cloudflare.com/workers/runtime-apis/handlers/scheduled/> |
| `queue`                                                                                                                                                        | Workers queue consumer                                                                                                                                        | <https://developers.cloudflare.com/queues/configuration/javascript-apis/>    |
| `alarm`                                                                                                                                                        | Durable Object alarm                                                                                                                                          | <https://developers.cloudflare.com/durable-objects/api/alarms/>              |
| `webSocketMessage`, `webSocketClose`, `webSocketError`                                                                                                         | Durable Object hibernatable WebSocket                                                                                                                         | <https://developers.cloudflare.com/durable-objects/api/base/>                |
| `connectedCallback`, `disconnectedCallback`, `adoptedCallback`, `attributeChangedCallback`, `observedAttributes`                                               | custom elements                                                                                                                                               | <https://html.spec.whatwg.org/multipage/custom-elements.html>                |
| `toJSON`, `then`, `toString`, `valueOf`                                                                                                                        | ECMAScript (JSON.stringify, thenables, conversion)                                                                                                            | <https://tc39.es/ecma262/>                                                   |
| `render`, `componentDidMount`, `componentDidUpdate`, `componentWillUnmount`, `componentDidCatch`, `getDerivedStateFromError`, `shouldComponentUpdate`          | React class components                                                                                                                                        | <https://react.dev/reference/react/Component>                                |
| `mkdir`, `readdir`, `stat`, `realpath`, `isDirectory`, `isFile`                                                                                                | node:fs (`fsPromises`, `fs.Dirent`, `fs.Stats`), in IPC's managed `build-fs` adapter only (`runtime/build-fs.ts` in IPC, `src/_ipc/build-fs.ts` in a package) | <https://nodejs.org/api/fs.html>                                             |
| `setup`, `teardown`                                                                                                                                            | Vitest global setup files                                                                                                                                     | <https://vitest.dev/config/>                                                 |
| Story exports (`StoryObj`, `Story`, `StoryFn`) and the default `Meta` export of a `*.stories.*` file                                                           | Storybook Component Story Format                                                                                                                              | <https://storybook.js.org/docs/api/csf>                                      |
| PascalCase members and consts typed as React components (rule 2)                                                                                               | JSX                                                                                                                                                           | <https://react.dev/learn/your-first-component>                               |
| `on` + an uppercase letter (`onClick`, `onSubmit`) as a prop or property signature (not a class property, which is a handler the class defines: `handleClick`) | React and DOM event props                                                                                                                                     | <https://react.dev/learn/responding-to-events>                               |

Each link was requested on 2026-12-25 and answered 200 (the node:fs page at 07:17Z, sha256 dad66a01…c080, names
`fsPromises.mkdir`, `fsPromises.readdir`, `fsPromises.stat`, `fsPromises.realpath`, `dirent.isDirectory`,
`dirent.isFile`, `stats.isDirectory` and `stats.isFile`), and each page names the identifiers listed for it. The
Storybook page (read 2026-12-25T07:06Z, sha256 0aea7485…b664) says story names come from "the best practice of
starting story exports with an uppercase letter (i.e., use UpperCamelCase)" and that "CSF 3 and earlier require the default
export of" `meta`. The React page (read 2026-12-25T07:06Z, sha256 e8b7782c…92f4) says component names "must start with
a capital letter". Computed
`Symbol.*` members have no identifier name and are not checked.

## Files IPC manages in a package

Files IPC syncs into a package (`src/_ipc/*`, such as `build-fs.ts`, `display-path.ts`, `glob.ts`) cannot be edited
there, so they pass the check as shipped: IPC renames them to the rules, and the node:fs names its `build-fs` adapter
mirrors are built in for that file only (table above). A package's own port that exactly mirrors node:fs (so an app
can pass `fs` whole) lists those member names in its own `platformNames`, each with the node:fs doc link.

## Everything else

- An adapter that exactly mirrors a platform API (node:fs `stat`, `realpath`, `readdir`) lists those names in
  `"internal-package-contract"."naming"."platformNames"`, each with the platform's doc link.
- A member an outside shape names on one type, such as a test fake of `Buffer.isBuffer`, takes a `platformMembers`
  entry for that type, so the name stays checked everywhere else.
- Any other name or signature a third party fixes takes a record in `.repo-contract/exceptions/naming.json` with the
  version 2 fields, `revisitWhen` included.
- A renamed or reshaped published export or member gets a MIGRATING row (old → new) and a breaking changeset. No
  deprecated aliases.

**Next:** [Exceptions](exceptions.md).
