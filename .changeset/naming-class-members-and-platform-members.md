---
"@maverickcer/internal-package-contract": minor
---

Breaking: `Naming` checks class properties that hold a function, written as an arrow or function, callable by type
(`mkdir = makeDirectory`), or declared with a function type. A handler a class defines is `handleX`; `onX` stays for
props. A class member that a type the class implements or extends declares now follows that declaration: it is judged
where the package declares it, and passes when a dependency or TypeScript's library declares it. A new
`platformMembers` setting, `{ owner, member, source, file? }`, exempts one member an outside shape fixes, name and
parameters, on one interface, type alias or class only; an entry that no member matches fails the check, named. An
object literal's member that can be called follows the type its place declares (a variable's type, `satisfies`, or a
call's declared parameter, a generic one through its constraint) the same way, and is judged by its own name when no
type declares it or the type does not resolve. Each string key a mapped type turns into a function member is judged
at the union that declares it, unless a dependency or TypeScript's library declares that union.
