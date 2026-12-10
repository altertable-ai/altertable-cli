# Agent guide — altertable-cli

Executor-oriented router for agents working in this repository. User-facing docs live in [README.md](README.md).

## What this repo is

Altertable CLI — a TypeScript/Bun command-line tool for querying and managing the Altertable data platform. Source lives in `cli/`; black-box Bun tests in `tests/`; API specs in the `specs/` git submodule.

## How we work

- Start every task with [`cli-mode`](.agents/skills/cli-mode/SKILL.md). It picks the playbook, principles, and domain skills for the change.
- Verify every code change with [`verify-cli`](.agents/skills/verify-cli/SKILL.md).
- In a PR that changes what the CLI prints, add transcripts or a recording with [`terminal-media`](.agents/skills/terminal-media/SKILL.md). Never show real profiles, tokens, or customer data.
- Skills live in `.agents/skills/`; Claude Code reads them through the `.claude/skills` link.

## Where to work

| Path                   | When to edit                                               |
| ---------------------- | ---------------------------------------------------------- |
| `cli/src/`             | CLI commands, HTTP clients, formatting, config             |
| `cli/src/**/*.test.ts` | Colocated Bun unit tests for CLI logic                     |
| `data-app/starter/`    | Generated SDK fixture; only `bun.lock` is versioned        |
| `data-app/tests/`      | Browser tests and fixtures consuming the published package |
| `tests/`               | Black-box end-user CLI tests run through `bin/altertable`  |
| `specs/`               | Client API specs (submodule — read-only from this repo)    |
| `bin/altertable`       | Dev launcher — do not edit                                 |

For data app starter, distribution, and browser work, follow [data-app/AGENTS.md](data-app/AGENTS.md).

## Start here

```bash
git submodule update --init --recursive   # first checkout only
bun run setup                             # install dependencies and generate the data app starter
```

Setup generates the starter from `@altertable/data-app-examples`; see [data-app/README.md](data-app/README.md) for browser prerequisites. Checks for every kind of change, including data app changes, are in [`verify-cli`](.agents/skills/verify-cli/SKILL.md).

## Deep guides

- [cli/AGENTS.md](cli/AGENTS.md) — CLI architecture, file map, command tree, and invariants
- [data-app/README.md](data-app/README.md) — data app source, distribution, setup, upgrades, and tests
- [specs/AGENTS.md](specs/AGENTS.md) — spec submodule contribution rules (different concern)
- [DEVELOPMENT.md](DEVELOPMENT.md) — build, compile, release, spec conformance
- [CONTRIBUTING.md](CONTRIBUTING.md) — PR workflow

## Do not edit

- `bin/altertable` — thin launcher (`exec bun run cli/src/cli.ts`)
- `cli/src/generated/**` — run `cd cli && bun run generate` after OpenAPI changes
- `cli/dist/**` — build output
- Secrets, credentials, or `.env` files

## Submodule

Initialize before first verify or spec work:

```bash
git submodule update --init --recursive
```
