# Platform catalog

Use these APIs for their concern. Extend one instead of building a local variant. A new platform API adds a row here and, where a lint rule can catch its bypass, that rule in `cli/.oxlintrc.json`.

`Enforced by` names an oxlint rule or a package script. `bun run --cwd cli lint:skills` checks that each one exists, and that each file named in `Use` still exports the APIs listed before it. A dash means review is the only guard. Paths are under `cli/src/`.

| Concern               | Use                                                                       | Instead of                                                        | Enforced by                                         |
| --------------------- | ------------------------------------------------------------------------- | ----------------------------------------------------------------- | --------------------------------------------------- |
| Commands              | `defineCommand` and `defineArguments` from `lib/command.ts`               | Hand-parsed argv, parallel help or flag lists                     | `generate:check`                                    |
| Help and completion   | Command `metadata` and `args`, read by `lib/command-descriptor.ts`        | Per-consumer command tables                                       | `generate:check`                                    |
| Success output        | `writeCommandOutput` from `lib/command-output.ts`, or the `sink`          | `console.*` or writing to `process.stdout`                        | `no-console`                                        |
| Query results         | `writeQueryOutput` from `lib/query-output.ts`                             | Command-local CSV, JSON, or table rendering                       | —                                                   |
| Management tables     | `renderManagementOutput` from `lib/management-output.ts`                  | Command-local table layouts                                       | —                                                   |
| Long output           | `writePagedOutput` from `lib/pager.ts`                                    | Spawning a pager by hand                                          | —                                                   |
| Warnings              | `writeCliWarning` and `CliWarningCode` from `lib/warnings.ts`             | `console.error`, `writeHuman`, or hand-written `[WARN]` lines     | `no-console`                                        |
| Deprecations          | `deprecated` on a flag in `args` or on command `metadata`                 | Hand-written deprecation warnings or "Deprecated" in descriptions | —                                                   |
| Debug output          | `logDebug` from `lib/log.ts`                                              | `console.error`                                                   | `no-console`                                        |
| Progress              | `startProgress` and `createUploadProgressReporter` from `lib/progress.ts` | Hand-written spinners or carriage returns                         | —                                                   |
| Prompts               | `defaultPrompts` from `ui/prompts.ts`, injected for tests                 | Reading stdin directly                                            | —                                                   |
| HTTP to either plane  | `sendHttp` and `sendHttpStream` from `lib/http-request.ts`                | `fetch`                                                           | `no-restricted-globals`                             |
| Retries               | `lib/http-retry.ts`, applied inside `lib/http.ts`                         | Retry loops in commands                                           | —                                                   |
| Environment variables | `readEnv` and `setEnv` from `lib/env.ts`, declared in `ENV_SCHEMA`        | `process.env`                                                     | `no-restricted-properties`                          |
| Errors and exit codes | `CliError` and `ConfigurationError` from `lib/errors.ts`                  | `process.exit` or new numeric codes                               | `no-restricted-properties`                          |
| Profiles and secrets  | `lib/profile/model.ts` and `lib/profile-configure-core.ts`                | Reading config files or keychains directly                        | —                                                   |
| File arguments        | `readFileArgument` from `lib/file-argument.ts`                            | Command-local `@file` and `@-` handling                           | —                                                   |
| Counts in messages    | `pluralize` and `pluralizeLabel` from `lib/pluralize.ts`                  | Inline `s` suffixes                                               | —                                                   |
| Test and example data | The Brightfold world in `test-utils/world.ts`                             | Acme, Jane, Alice, foo, and other placeholders                    | —                                                   |
| Imports               | The `@/` alias for `src/`                                                 | Relative imports across folders                                   | `no-relative-import-paths/no-relative-import-paths` |

Only the files that implement a concern may bypass its rule; `cli/.oxlintrc.json` lists them in `overrides`. Tests and `src/test-utils/` are exempt.
