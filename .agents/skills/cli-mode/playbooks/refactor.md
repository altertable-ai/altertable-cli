# Refactor

Behavior stays the same. Tests that change only because internals moved were testing the wrong thing.

1. State the one concept you are restructuring around and why its current shape costs something. Similar syntax alone is not a shared concept.
2. Confirm that tests cover the behavior through the command line or a module's public API. Add those tests first where they are missing.
3. Sketch the target shape from the callers' side. Name it after the domain concept, not the mechanism.
4. Move every caller to the new shape, then delete the old one in the same change. When the same edit repeats across about 10 places or more, write and run a codemod.
5. Keep code used by one command family in its `lib/`. Move it to `cli/src/lib/` only when a second family needs it.
6. Read `cli/src/lib/http.ts`, `lib/profile-configure-core.ts`, `lib/query-format.ts`, and `commands/api/lib/http.ts` in full before restructuring them; they are the largest shared files.
7. Verify with `bun run check --quick`, and confirm that `bun run --cwd cli generate:check` reports no drift.
