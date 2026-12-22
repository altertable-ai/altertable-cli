# Agent guide — `cli/`

Repo-level router: [../AGENTS.md](../AGENTS.md).

Executor-oriented notes for working in the TypeScript CLI subtree.

## Scope

- Source: `cli/src/`; entry point: `src/cli.ts`
- Runtime: [Bun](https://bun.sh); version pinned in [../.bun-version](../.bun-version)
- Full user docs: [README](../README.md)

## Verification

Commands, focused tests, and the reviewer handoff live in [`verify-cli`](../.agents/skills/verify-cli/SKILL.md).

## Architecture

- **Dual-plane auth**: lakehouse data plane (HTTP Basic) vs management REST (Bearer API key). See root README credential tables.
- **`CliRuntime` + `OutputSink`** (`src/lib/runtime.ts`): the runtime owns the parsed global flags (`json`, `debug`, `profile`, timeouts) and the output sink derived from them. `defineCommand` injects `runtime`, `sink`, and a lazy `execution` context into every command handler. Commands pass `sink` to output helpers rather than writing to the console.
- **Command descriptor contract** (`src/lib/command-descriptor.ts`): command metadata, arguments, finite values, and child commands are normalized once for human help, structured agent help, shell completion, and generated documentation. Declare presentation data on `metadata` and `args`; do not build parallel command representations in consumers.
- **Direct execution**: a leaf command parses its arguments, builds a plain request value, sends it, and presents the result. Request values stay declarative as the seam for a future dry-run mode; there is no operation/effect framework.
- **`writeCommandOutput`** (`src/lib/command-output.ts`): unified success output — raw API, normalized envelopes, tabular management, deletes. Commands pass their injected `sink` explicitly.
- **When to use `sink` directly**: bespoke output (custom tables, metadata messages) — `sink.writeJson`, `sink.writeHuman`, `sink.writeMetadata`.
- **When to use helpers**: API-shaped responses with `--json` parity — pass `sink` as the last argument.
- Lakehouse streaming lives in `lakehouse/`; query presentation lives in `query-output.ts` and `query-format.ts`.

## Conventions

- The generated starter and its authoring guides come from the pinned `@altertable/data-app-examples` package. Change examples in the SDK repository; this CLI owns distribution, identity injection, the frozen lockfile, and integration tests. See [data app integration](../data-app/README.md).
- Runtime contracts and UI components are maintained in [the Data App repository](https://github.com/altertable-ai/data-app). This repository owns the starter and its integration with CLI commands.

- Declare and export each command immediately after its imports; keep supporting helpers and types below it.
- Import command types and `defineArguments` from `src/lib/command.ts`; its metadata drives parsing, help, completion, and generated documentation.
- Derive related argument schemas from shared fragments instead of repeating flag definitions.
- Function declarations over const function expressions (except one-liners)
- Types over interfaces
- Explicit variable names; match surrounding file style
- Minimal scope — focused diffs only

## Output, errors, and tests

Output, warning, and error rules live in [`cli-output`](../.agents/skills/cli-output/SKILL.md). Test hygiene, including secrets and config, lives in [`verify-cli`](../.agents/skills/verify-cli/SKILL.md).

## Specs

- API specs live in the `specs/` submodule (see [DEVELOPMENT.md](../DEVELOPMENT.md))
- Lakehouse spec conformance table: [CLI spec conformance (lakehouse)](../DEVELOPMENT.md#cli-spec-conformance-lakehouse)

## File map

| Path                                  | Responsibility                                           |
| ------------------------------------- | -------------------------------------------------------- |
| `src/cli.ts`                          | Root command, global flags, error bootstrap              |
| `src/commands/<family>/index.ts`      | One top-level command group                              |
| `src/commands/<family>/<name>.ts`     | One leaf command                                         |
| `src/commands/<family>/lib/*`         | Implementation private to that command family            |
| `src/lib/*`                           | Code shared by multiple command families                 |
| `src/test-utils/*`                    | Shared CLI test harnesses and temporary workspaces       |
| `src/generated/openapi-types.ts`      | Generated — run `bun run generate` after OpenAPI changes |
| `src/generated/openapi-operations.ts` | Generated operation index for `api route`                |
| `src/**/*.test.ts`                    | Unit tests colocated beside their subject                |
| `../tests/*.test.ts`                  | Black-box end-user CLI tests at repo root                |
| `../tests/integration.e2e.ts`         | Mock-server lakehouse integration test                   |

**Largest/hot files** — read before large refactors: `lib/http.ts`, `lib/profile/model.ts`, `lib/query-format.ts`, `commands/api/lib/http.ts`.

| Module                                  | Role                                                             |
| --------------------------------------- | ---------------------------------------------------------------- |
| `commands/query/`, `append/`, `upload/` | Data-plane commands                                              |
| `commands/api/`                         | Management HTTP invoker (`api /path`), spec, routes              |
| `commands/api/lib/http.ts`              | HTTP invoker logic for `api`                                     |
| `commands/api/lib/body.ts`              | `--input`, `-f key=value`, and `-F key=value` body builders      |
| `lib/config-files.ts`                   | `key=value` file format and atomic writes                        |
| `lib/profile-store.ts`                  | Profile directories, active profile, stored settings             |
| `lib/secrets.ts`                        | Secrets in the system vault or the credentials file              |
| `lib/profile-configure.ts`              | Validates and saves one credential and its endpoints             |
| `commands/profile/lib/configure*.ts`    | `profile configure` flags and interactive wizard (`--scope`)     |
| `lib/profile-status.ts`                 | Post-configure credential verification (`configureVerify`)       |
| `lib/profile/model.ts`                  | Profile inspect, update, rename, delete, and credential presence |
| `commands/profile/`                     | Profile subcommands, `profile configure`, `profile show`         |
| `lib/query-output.ts`                   | Shared query output formats and sink dispatch                    |
| `lib/http.ts`                           | Shared HTTP transport, logging, mock file support                |
| `lib/update/`                           | Release lookup, self-update, and the update notice               |
| `lib/management/`                       | Shared management identity, catalogs, and presentation           |
| `commands/catalogs/lib/requests.ts`     | Declarative catalog create request builder                       |
| `ui/prompts.ts`                         | Shared interactive prompt adapter and types                      |
| `lib/errors.ts`                         | Exit codes, `CliError`, JSON error envelope                      |
| `commands/completion/lib/spec.ts`       | Projects the command descriptor into shell completion data       |
| `lib/command-descriptor.ts`             | Shared help, completion, and documentation command contract      |

## Command tree

Source of truth: `src/commands/index.ts`. Verify with `bin/altertable --help`.

```
altertable
├── login, logout
├── app
│   └── create, dev, build, lint, upgrade, validate, publish, update
├── profile
│   └── configure, show, list, status, switch, current, env, rename, delete
├── catalog
│   └── create
├── query <SQL>
│   └── list, show, top, cancel
├── schema, duckdb
├── append <DATA>
│   └── status
├── upload, upsert, doctor
├── api
│   ├── spec
│   ├── route
│   └── <PATH> [-X GET|POST|PATCH|DELETE|PUT]
├── update (alias: upgrade)
└── completion
    ├── install [bash|fish|zsh]
    ├── generate [bash|fish|zsh]
```

`query`, `append`, `catalog`, `api`, and `completion` combine direct parent behavior with
real subcommands. The parser resolves one invocation from command metadata, then executes
only the selected handler. Declare intentional direct/subcommand ambiguity through command
metadata; do not inspect or rewrite raw argv in parent handlers.

## Playbooks

Step-by-step recipes for new commands, management operations, error contract changes, deprecations, and refactors live in [`cli-mode`](../.agents/skills/cli-mode/SKILL.md).

## Invariants (do not break)

- Exit codes 0–10 stable (`errors.ts`)
- `--json`: success JSON on stdout; stderr holds one JSON object per line (warnings, then at most one error envelope)
- Dual-plane configure: one authentication mechanism per flag-based invocation; the interactive wizard may configure both planes in one session
- HTTP log redaction in tests (`setupHttpLog` / `readHttpLog` in `tests/helpers.ts`)
- `bin/altertable` launcher unchanged
