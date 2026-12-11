# Platform catalog

Use these APIs for their concern. Extend one instead of building a local variant. Paths are under `cli/src/`.

Only review guards these. Lint already rejects `console`, `fetch`, `process.env`, `process.exit`, and relative imports in `src/`, and its messages name the API to use. When a lint rule starts enforcing a row, remove the row and put the guidance in the rule's message.

| Concern               | Use                                                                       | Instead of                                                        |
| --------------------- | ------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Query results         | `writeQueryOutput` from `lib/query-output.ts`                             | Command-local CSV, JSON, or table rendering                       |
| Management tables     | `renderManagementOutput` from `lib/management-output.ts`                  | Command-local table layouts                                       |
| Long output           | `writePagedOutput` from `lib/pager.ts`                                    | Spawning a pager by hand                                          |
| Warnings              | `writeCliWarning` from `lib/warnings.ts`                                  | `sink.writeHuman` or hand-written `[WARN]` lines                  |
| Command arguments     | `args.<name>`, typed from the command's `args` declaration                | Casts, `String(args.x)`, or checks the parser already makes       |
| Deprecations          | `deprecated` on a flag in `args` or on command `metadata`                 | Hand-written deprecation warnings or "Deprecated" in descriptions |
| Progress              | `startProgress` and `createUploadProgressReporter` from `lib/progress.ts` | Hand-written spinners or carriage returns                         |
| Prompts               | `defaultPrompts` from `ui/prompts.ts`, injected for tests                 | Reading stdin directly                                            |
| JSON request bodies   | `json` on `HttpRequest` from `lib/http-request.ts`                         | `JSON.stringify` with a hand-set `contentType`                    |
| Thrown values         | `errorMessage` and `isErrnoError` from `lib/errors.ts`                    | `instanceof Error ? … : String(…)` or casts to read `error.code`  |
| Retries               | `lib/http-retry.ts`, applied inside `lib/http.ts`                         | Retry loops in commands                                           |
| Profiles and secrets  | `lib/profile/model.ts` and `lib/profile-configure-core.ts`                | Reading config files or keychains directly                        |
| File arguments        | `readFileArgument` from `lib/file-argument.ts`                            | Command-local `@file` and `@-` handling                           |
| Counts in messages    | `pluralize` and `pluralizeLabel` from `lib/pluralize.ts`                  | Inline `s` suffixes                                               |
| Test and example data | `brightfold` from `test-utils/world.ts`                                   | Acme, Jane, Alice, foo, and other placeholders                    |
