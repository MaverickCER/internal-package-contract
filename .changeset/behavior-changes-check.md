---
"@maverickcer/internal-package-contract": minor
---

Breaking: a new standard check, `BehaviorChanges`, fails when a branch changes or removes what an existing test expects
and none of its changesets says what that means. Add a line to one: `Behavior change: <what a user sees now>`, with a
breaking bump, or `Behavior unchanged: <why the tests changed>`. `ApiContract` and `SurfaceContract` see a type or a
command that changes, and neither sees another result behind the same type. The `app` preset leaves the check out.

Behavior change: this release renames most functions and rewords many messages, so many existing tests expect new names
and texts. The other notes of this release and `MIGRATING.md` name each one.
