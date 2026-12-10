---
name: verify-cli
description: Verify an Altertable CLI change and hand reviewers a command to try it. Use after any code change in this repository, before reporting it or opening a PR. PR media belongs to terminal-media.
---

# Verify CLI

This skill owns verification only. Playbooks live in [`cli-mode`](../cli-mode/SKILL.md), output rules in [`cli-output`](../cli-output/SKILL.md), and PR media in [`terminal-media`](../terminal-media/SKILL.md).

Run `bun run setup` once in a fresh clone or worktree, and `git submodule update --init --recursive` if `specs/` is empty.

## Workflow

1. If `cli/openapi/openapi.yaml` or command `metadata` or `args` changed, run `bun run --cwd cli generate`. `generate:check` fails on drift otherwise.
2. Run the focused tests for the change:

   | Change                      | Run from the repository root                                                       |
   | --------------------------- | ---------------------------------------------------------------------------------- |
   | Pure function in `lib/`     | `bun run --cwd cli test src/lib/<name>.test.ts`                                    |
   | Command validation          | `bun run --cwd cli test src/commands/<family>`                                     |
   | HTTP behavior               | Command tests with `ALTERTABLE_MOCK_HTTP_FILE`                                     |
   | Behavior a user sees        | `bun test "$PWD"/tests/<area>.test.ts`                                             |
   | Completion structure        | `bun run --cwd cli test src/commands/completion`                                   |
   | Data app starter or upgrade | `bun run --cwd cli data-app:check`, then `bun run --cwd cli data-app:test:browser` |

3. Run `bun run check --quick`. It runs typecheck, lint, format, generated drift, unit tests with coverage, Knip, and the black-box tests in `tests/`.
4. Before a PR, run `bun run check`, which adds data app browser tests and package checks.
5. For lakehouse HTTP paths, start the mock and run `bun run check --integration`. `scripts/verify.sh` prints the `docker run` command when the mock is not running.
6. Run the changed command through `bin/altertable` and read its human output, `--json` output, stderr, and exit code yourself.
7. Report the commands you ran, what you observed, and any gap, such as a path you could not reach without production credentials.

## Hand reviewers a command

For a change in behavior or output, end the report with a command a reviewer can paste. Keep it off their real profiles and secrets with a temporary config home:

```sh
ALTERTABLE_CONFIG_HOME="$(mktemp -d)" ALTERTABLE_SECRET_BACKEND=file \
  ALTERTABLE_API_BASE=http://0.0.0.0:15000 \
  ALTERTABLE_LAKEHOUSE_USERNAME=testuser ALTERTABLE_LAKEHOUSE_PASSWORD=testpass \
  bin/altertable query 'select 1'
```

Point it at the mock on port 15000 when the command needs the lakehouse. These are the mock variables other skills refer to. Never put real credentials, tokens, or customer data in the command.

## Test hygiene

- Tests set `ALTERTABLE_SECRET_BACKEND=file` and a temporary `ALTERTABLE_CONFIG_HOME`. Never commit credentials.
- Use the Brightfold world from `cli/src/test-utils/world.ts` for organizations, people, profiles, catalogs, and rows in tests, help examples, and docs. `tests/mock-http.ts` defaults to it.
- Assert redacted HTTP logs with `setupHttpLog` and `readHttpLog` from `tests/helpers.ts`.
- Lakehouse endpoint coverage lives in the [spec conformance table](../../../DEVELOPMENT.md#cli-spec-conformance-lakehouse).
