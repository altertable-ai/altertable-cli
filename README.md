# Altertable CLI

[![npm](https://img.shields.io/npm/v/@altertable/cli)](https://www.npmjs.com/package/@altertable/cli)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Query and manage your Altertable data platform from the terminal.

---

- [Quick start](#quick-start)
- [Installation](#installation)
  - [Install script](#install-script)
  - [npm](#npm)
  - [Prebuilt binaries](#prebuilt-binaries)
  - [From source](#from-source)
  - [Updates](#updates)
- [Authentication](#authentication)
  - [Management API key](#management-api-key)
  - [Browser login (OAuth)](#browser-login-oauth)
  - [Lakehouse credentials](#lakehouse-credentials)
  - [Dual-plane model](#dual-plane-model)
  - [Profiles](#profiles)
  - [Credential precedence](#credential-precedence)
- [Commands](#commands)
  - [Lakehouse](#lakehouse)
  - [Management](#management)
  - [Diagnostics](#diagnostics)
  - [Shell completion](#shell-completion)
- [Global flags](#global-flags)
- [Scripting](#scripting)
- [Development](#development)

For the complete generated command contract, see [COMMANDS.md](COMMANDS.md).

---

## Quick start

```bash
# 1. Install
curl -fsSL https://install.altertable.ai | sh

# 2. Configure credentials
altertable profile configure

# Or non-interactive (CI/scripts):
altertable profile configure --api-key atm_xxxx --env production
altertable profile configure --user your_username --password your_password

# 3. Verify (optional — the wizard verifies by default)
altertable profile show

# 4. Query
altertable query "SELECT id, email, plan FROM analytics.main.users LIMIT 10"
```

---

## Installation

### Install script

Recommended for macOS and Linux:

```bash
curl -fsSL https://install.altertable.ai | sh
```

### npm

```bash
npm install -g @altertable/cli
```

Requires [Bun](https://bun.sh) at runtime (used as the JS engine when running the npm package). You can also install the same package with `bun install -g @altertable/cli`.

### Windows (PowerShell)

Install Bun with its [Windows installer](https://bun.sh/docs/installation), then install the CLI with npm:

```powershell
irm https://bun.sh/install.ps1 | iex
```

Close and reopen PowerShell so the updated `PATH` is loaded, then run:

```powershell
Get-Command bun.exe
bun --version
npm install -g @altertable/cli
altertable --version
```

The npm CLI requires `bun.exe` on `PATH`; Node.js cannot run the CLI bundle.
Installing Bun with `npm install -g bun` can provide only npm's `bun.cmd` and
`bun.ps1` shims on `PATH`, which the CLI's generated PowerShell launcher cannot
use in place of `bun.exe`. Use Bun's Windows installer instead.

The shell install script and the prebuilt binaries below are currently for macOS
and Linux, not Windows. Windows users should use the npm installation above.

### Prebuilt binaries

Download the platform binary from [GitHub Releases](https://github.com/altertable-ai/altertable-cli/releases). Each release ships:

| Asset                     | Description                          |
| ------------------------- | ------------------------------------ |
| `altertable-darwin-arm64` | macOS Apple Silicon                  |
| `altertable-darwin-x64`   | macOS Intel                          |
| `altertable-linux-x64`    | Linux x86-64                         |
| `altertable-linux-arm64`  | Linux ARM64                          |
| `altertable-cli.js`       | Bun bundle (`bun altertable-cli.js`) |
| `cli-reference.json`      | Versioned CLI documentation data     |
| `cli-reference.schema.json` | JSON Schema for the CLI reference  |
| `checksums.txt`           | SHA-256 checksums for all assets     |
| `release-manifest.json`   | Versioned artifact and build metadata |

Verify and install:

```bash
shasum -a 256 -c checksums.txt --ignore-missing
chmod +x altertable-linux-x64
sudo mv altertable-linux-x64 /usr/local/bin/altertable
altertable --version
```

### From source

```bash
git clone https://github.com/altertable-ai/altertable-cli.git
cd altertable-cli
git submodule update --init --recursive
bun run setup
export PATH="$PWD/bin:$PATH"
altertable --version
```

### Updates

Update to the latest CLI release:

```bash
altertable update
altertable update --check  # check without installing
```

Install a specific older release with an explicit force:

```bash
altertable update 1.1.0 --force
```

`altertable update` automatically follows the current installation method:

- prebuilt release binaries update from GitHub Releases, verify `checksums.txt`, then replace the current binary atomically;
- npm-style installs use the package manager (npm, Bun, pnpm, or Yarn) and verify the installed `altertable --version`;
- source checkouts install the published CLI through the detected package manager.

The CLI also performs a silent daily update check after successful human-facing commands. Notices are written to stderr only, never to stdout, and are disabled for `--json`, `--agent`, CI, and non-TTY output.

Set `ALTERTABLE_NO_UPDATE_CHECK=1` or `ALTERTABLE_UPDATE_CHECK=never` to disable automatic checks.

---

## Authentication

The CLI talks to two independent APIs with separate auth schemes:

| Plane                    | Purpose                               | Auth                     |
| ------------------------ | ------------------------------------- | ------------------------ |
| **Management (control)** | `profile show`, `catalog`             | Browser OAuth or API key |
| **Lakehouse (data)**     | `query`, `upload`, `upsert`, `append` | HTTP Basic               |

Most users need both. Run the interactive wizard or configure each plane with flags:

```bash
# Interactive wizard (TTY) — configures management and lakehouse
altertable profile configure

# Plane-specific wizards
altertable profile configure --scope management
altertable profile configure --scope lakehouse

# Non-interactive (scripts/CI)
altertable profile configure --api-key atm_xxxx --env production
altertable profile configure --user your_username --password your_password
altertable profile configure --data-plane-url https://api.example.com
altertable profile show

# Verify stored credentials
altertable profile status
```

Passing `--user` and `--api-key` in a single invocation is not allowed. Run two separate `profile configure` calls — one per plane.

### Management API key

```bash
altertable profile configure --api-key atm_xxxx --env production

# Pipe the key from a secret store
printf '%s' "$KEY" | altertable profile configure --api-key-stdin --env production
```

Or via environment variables:

```bash
export ALTERTABLE_API_KEY="atm_xxxx"
export ALTERTABLE_ENV="production"
```

### Browser login (OAuth)

Sign in interactively with your browser instead of pasting an API key:

```bash
altertable login          # opens your browser, stores an OAuth session
altertable login --org brightfold --env staging
altertable logout         # clears stored credentials and settings for all profiles
```

The optional slug flags preselect an organization and environment on the browser authorization page. Review and approve the requested access there to complete login.

### Lakehouse credentials

```bash
altertable profile configure --user your_username --password your_password
```

Prefer reading secrets from stdin to avoid exposing them in process listings:

```bash
printf '%s' 'your_password' | altertable profile configure --user your_username --password-stdin
printf '%s' "$KEY" | altertable profile configure --api-key-stdin --env production
```

Plane URLs default to HTTPS. `--data-plane-url` can be saved by itself without changing credentials; `--control-plane-url` must be saved with a management credential so failed login/configure attempts do not leave a stale control-plane override. Localhost HTTP (`http://localhost`, `http://127.0.0.1`) works without extra flags; other HTTP URLs require `--allow-insecure-http`.

Or via environment variables:

```bash
# Option 1: pre-encoded HTTP Basic token
export ALTERTABLE_BASIC_AUTH_TOKEN="your_basic_auth_token"

# Option 2: username/password
export ALTERTABLE_LAKEHOUSE_USERNAME="your_username"
export ALTERTABLE_LAKEHOUSE_PASSWORD="your_password"
```

### Dual-plane model

Rules for updating credentials:

- Separate `profile configure` invocations — lakehouse and management credentials coexist in the active profile.
- Within one `profile configure` invocation — only one plane may be written.
- Within the same plane — a new value replaces the previous one.
- Environment variables override stored credentials when set.
- `altertable logout` removes **both** planes and resets endpoint overrides for all profiles.

### Profiles

Configuration is stored in `ALTERTABLE_CONFIG_HOME` when set, otherwise
`$XDG_CONFIG_HOME/altertable`, otherwise `~/.config/altertable`. Directory settings must
be absolute. The default home directory follows OS conventions (`HOME` on Unix, `USERPROFILE` on Windows).

Credentials use macOS Keychain when available and the current user's Windows
Credential Manager on Windows. Windows access goes through Windows PowerShell, with
secret values passed over stdin rather than process arguments. Existing Windows file
credentials move to Credential Manager when first read and leave the file only after
native storage succeeds. Credential Manager errors fail the command instead of
saving plaintext; each Windows secret can be at most 2,560 bytes.

Other systems use a plaintext file with Unix mode `600`. Set
`ALTERTABLE_SECRET_BACKEND=file` to use the file everywhere (for example, in CI or
where PowerShell is restricted), or `ALTERTABLE_SECRET_BACKEND=windows` to require
Credential Manager. Keep the configuration directory private; Windows ACLs are not
checked when the file backend is selected.

Named profiles store credentials and endpoint overrides per environment. Global display defaults (`query_layout`, `query_max_width`, `query_pager`) stay in the root config and apply to all profiles.

Profile names can be provided explicitly, or derived from an organization slug and environment as `<org>_<env>`. Derived names are normalized to lowercase safe profile names, for example `Brightfold` + `Production` becomes `brightfold_production`.

```bash
# Browser login creates or reuses the signed-in org_env profile and switches to it
altertable login

# Or store the signed-in session in the current profile
altertable login --replace-profile

# Set up multiple environments with explicit profile names
altertable profile configure brightfold_staging --api-key atm_xxx --env staging
altertable profile configure brightfold_production --api-key atm_yyy --env production

# Switch the sticky active profile
altertable profile switch brightfold_staging

# Or choose interactively
altertable profile switch

# Use a profile for one command
altertable --profile brightfold_production profile show

# Use a profile for the current shell or direnv
eval "$(altertable profile env brightfold_staging)"

# Inspect profiles
altertable profile list
altertable profile current
altertable profile status
altertable profile show brightfold_staging
```

Advanced profile commands manage endpoint overrides and inspect existing profiles:

```bash
# Verify credentials and show the profile (identity + credential details)
altertable profile status brightfold_staging

# Print a shell snippet for direnv or manual use
altertable profile env brightfold_staging

# Rename a profile
altertable profile rename brightfold_staging brightfold_stage
```

Profile selection precedence: `--profile` flag → `ALTERTABLE_PROFILE` env var → `active_profile` config → `default`.

| Scope                   | Stored there                                                                                                |
| ----------------------- | ----------------------------------------------------------------------------------------------------------- |
| Global root `config`    | Active profile and display/update preferences such as query layout, query width, and update checks          |
| Profile-specific config | Credentials metadata, endpoint overrides, organization/principal metadata, and credential expiry timestamps |

`profile status` runs live credential verification and then renders `profile show` (identity and credential details, including OAuth and auto-provisioned lakehouse credential expiry when present) followed by the verification result. It exits `0` when at least one credential is configured and every configured credential verifies, and `1` when no credentials are configured or any verification fails. The complete report remains on stdout in human, `--json`, and `--agent` modes. `profile show` is observational and always exits `0` after a successful read; empty or partial profiles include setup guidance in human output and a structured `next_steps` array in JSON output. `profile show --config` additionally prints the config dir, profile config file, and secret store paths.

### Credential precedence

**Management plane**

| Priority    | API key                  | Environment slug      | Control-plane base               |
| ----------- | ------------------------ | --------------------- | -------------------------------- |
| 1 (highest) | `ALTERTABLE_API_KEY`     | `ALTERTABLE_ENV`      | `ALTERTABLE_MANAGEMENT_API_BASE` |
| 2           | profile secret `api-key` | profile `api_key_env` | profile `management_api_base`    |
| 3 (default) | —                        | —                     | `https://app.altertable.ai`      |

**Lakehouse plane**

| Priority | Credentials                                                       | Data-plane base             |
| -------- | ----------------------------------------------------------------- | --------------------------- |
| 1        | `ALTERTABLE_BASIC_AUTH_TOKEN`                                     | `ALTERTABLE_API_BASE`       |
| 2        | `ALTERTABLE_LAKEHOUSE_USERNAME` + `ALTERTABLE_LAKEHOUSE_PASSWORD` | profile `api_base`          |
| 3        | stored basic token / user+password                                | `https://api.altertable.ai` |

> **Note:** Setting `ALTERTABLE_ENV` overrides the slug in `/environments/{env}/…` paths without changing the Bearer token. Make sure the env var, stored `api_key_env`, and API key permissions all refer to the same environment.

You can also override endpoints per-command with flags:

| Purpose                    | Flag                  | Environment variable             |
| -------------------------- | --------------------- | -------------------------------- |
| Management / control plane | `--control-plane-url` | `ALTERTABLE_MANAGEMENT_API_BASE` |
| Lakehouse / data plane     | `--data-plane-url`    | `ALTERTABLE_API_BASE`            |

---

## Commands

### Lakehouse

**Query**

```bash
altertable query "SELECT id, email, plan FROM analytics.main.users LIMIT 10"

# Read SQL from a file, or from stdin with @-
altertable query @report.sql
cat report.sql | altertable query @-

# Human layout and script-friendly formats
altertable query "SELECT event, user_id, timestamp FROM analytics.main.events ORDER BY timestamp DESC LIMIT 10"
altertable query "SELECT event, user_id, timestamp FROM analytics.main.events ORDER BY timestamp DESC LIMIT 10" --layout auto
altertable query "SELECT event, user_id, timestamp FROM analytics.main.events ORDER BY timestamp DESC LIMIT 10" --layout table
altertable query "SELECT event, user_id, timestamp FROM analytics.main.events ORDER BY timestamp DESC LIMIT 10" --layout line
altertable query "SELECT * FROM analytics.main.events ORDER BY timestamp DESC LIMIT 10" --columns event,user_id,timestamp
altertable query "SELECT * FROM analytics.main.events ORDER BY timestamp DESC LIMIT 10" --max-width 24

# Serialized / API-native output
altertable query "SELECT id, email, plan FROM analytics.main.users LIMIT 100" --format csv
altertable query "SELECT id, email, plan FROM analytics.main.users LIMIT 100" --format jsonl --output events.jsonl
altertable query "SELECT id, email, plan FROM analytics.main.users LIMIT 100" --format parquet --output users.parquet
altertable query "SELECT id, email, plan FROM analytics.main.users LIMIT 100" --format markdown
altertable query "SELECT id, email, plan FROM analytics.main.users LIMIT 100" --json

# Chart as one self-contained HTML file
altertable query @revenue.sql --visualization spec.json --title "Daily revenue" --output revenue.html

# Request options
altertable query "SELECT 1" --compute-size M
altertable query "SELECT * FROM users" --catalog analytics --schema main --dialect snowflake
altertable query "SELECT date_trunc('day', now())" --timezone Europe/Paris

# Long results — pipe through a pager
altertable query "SELECT * FROM analytics.main.orders ORDER BY created_at DESC" --pager always
altertable query "SELECT * FROM analytics.main.orders ORDER BY created_at DESC" --pager never

# JSON for scripting
altertable --json query "SELECT 1"

# Agent-friendly preset (structured JSON, no pager or terminal styling)
altertable --agent query "SELECT 1"
```

Human output is the default and respects `--layout auto|table|line`, `--columns`, `--max-width`, and `--pager auto|always|never`. Use `--format csv|jsonl|parquet` to stream those encodings from the lakehouse API, `--format markdown` for CLI-rendered markdown, or the global `--json`/`--agent` flags for structured JSON. API-native formats cannot be combined with `--json`/`--agent` or layout/pager flags. `--output` writes to a file (stdout by default). `--compute-size` defaults to `AUTO` (omitted with `--session-id` unless set explicitly). `--timezone` sets the session time zone to an IANA name such as `Europe/Paris`; without it, the session runs in UTC.

#### Charts

`--visualization` takes the path of a JSON spec, draws the query result as a chart, and writes one HTML page that opens in any browser without a network connection. The spec names a chart type and the result columns to draw:

```json
{
  "type": "chart",
  "x": "day",
  "series": [
    { "id": "revenue", "label": "Revenue", "value": "revenue", "mark": "bar" }
  ],
  "valueFormat": { "kind": "currency", "currency": "USD" }
}
```

The types are `chart`, `pie`, `beeswarm`, `scatter`, `breakdown`, `heatmap`, `funnel-flow`, `funnel`, `retention`, `journey`, `ranked-list`, `world-map`, and `table`. The [`@altertable/data-app-visualization`](https://www.npmjs.com/package/@altertable/data-app-visualization) package documents them and ships a JSON Schema for each.

- `--title` adds a title above the chart.
- `--theme` sets the colors of the page: `light` (default) or `dark`.
- `--output` is required, and replaces an existing file.
- The CLI checks the spec before running the query, and its columns against the result. It draws nothing from an empty result, or from one that reached a row limit set by the server.
- The page holds every column of the result, including those the chart does not show. Select only what you want to share.
- PNG output is not supported yet, and `--format`, `--layout`, `--columns`, `--max-width`, and `--pager` do not apply.

Set display defaults in `~/.config/altertable/config`:

```ini
query_layout=auto       # auto | table | line
query_max_width=32      # integer >= 8
query_pager=auto        # auto | always | never
```

**Append and upload**

```bash
altertable append '{"event":"checkout_completed","user_id":"usr_123","revenue":99}' --to analytics.main.events
altertable append '[{"event":"page_view","user_id":"usr_123"},{"event":"signup","user_id":"usr_456"}]' --to analytics.main.events --sync

altertable upload orders.parquet --to analytics.main.orders --mode overwrite
altertable upsert users.csv --to analytics.main.users --key id
```

Upload mode defaults to `create`; valid modes are `create`, `append`, and `overwrite`.
Input format is inferred from `.csv`, `.json`, or `.parquet` and can be overridden
with `--format`. Targets use `catalog.schema.table`; percent-encode literal dots
inside a component, for example `customer%2E360.main.users`.

**Inspect async operations**

```bash
altertable query list
altertable query top --watch
altertable query show <query-uuid>
altertable query cancel <query-uuid>
altertable append status <append-id>
```

### Management

Product-level commands stay at the top level. The full management REST surface is available via `altertable api` (HTTP invoker):

```bash
altertable profile show
altertable catalog
altertable catalog create Analytics

# Explore the bundled OpenAPI contract
altertable api spec
altertable api spec --json   # raw JSON document
altertable api route         # index of paths and methods
altertable api route createDatabase

# HTTP calls — path is relative to /rest/v1 (base URL from config)
altertable api /whoami
altertable api /environments/production/connections
altertable api '/environments/production/connections?limit=10'
altertable api /service_accounts -f label="CI Bot"
altertable api /environments/production/databases -f name=Analytics -F read_only=false
altertable api /environments/production/databases --input create-analytics-catalog.json
altertable api "/service_accounts/$SERVICE_ACCOUNT_ID" -X DELETE
altertable api "/environments/production/connections/$CONNECTION_ID" -X PATCH --input rename-warehouse-connection.json
```

Use `--env <slug>` to substitute `{environment_id}` in paths copied from `api route`. Prefer full paths like `/environments/production/...` when the environment is known.
The method defaults to `GET`, switches to `POST` when request parameters or input are provided, and can be overridden with `-X/--method`. Use `-f/--raw-field` for strings and `-F/--field` for typed values (`true`, `false`, `null`, integers, or `@file`). Forced `GET` and `DELETE` requests put fields in the query string; `POST`, `PATCH`, and `PUT` use fields as the JSON body unless `--input` is supplied, in which case fields become query parameters.

For advanced or provider-specific payloads, read JSON from a file or stdin with `--input`:

```bash
altertable api /environments/production/connections --input postgres-connection.json
printf '%s' '{"name":"Analytics"}' | altertable api /environments/production/databases --input -
```

### Data apps from Git

Hosted data apps are a single `index.tsx`. Keep the project that `altertable app create` generates in Git, and bundle it before you publish:

```bash
altertable app bundle --dir ./my-app --out index.tsx
altertable app validate --file index.tsx
altertable app update APP-1 --file index.tsx
```

`app bundle` needs no separate Bun or Node.js, so it runs in CI and scheduled sandboxes that have only the `altertable` binary. It installs the versions in `bun.lock`, so commit that file and allow access to the npm registry. The same project and CLI version always give the same output. Hosted apps have their own page, so only the module scripts and styles of `src/index.html` are kept; other scripts and elements outside `#root` are errors. In the project, `app.ts` can import only types and the packages that hosted apps provide. The host does not type-check bundled code; run `altertable app lint` for that.

### Diagnostics

Run read-only checks against the selected profile, credential store, and both API
planes:

```bash
altertable doctor
altertable doctor --offline
altertable --json doctor
```

`--offline` validates only local configuration and credential presence. Network
checks use the global `--connect-timeout` and `--read-timeout` values. Doctor
findings do not refresh OAuth tokens, provision lakehouse credentials, or modify
profile files. A completed diagnostic exits `0` when healthy (warnings alone are
successful) and `1` when any check fails. Human, `--json`, and `--agent` modes all
write the complete report to stdout, including unhealthy reports.

### Shell completion

Install completion for bash, zsh, or fish:

```bash
altertable completion install
```

The CLI detects your shell from `$SHELL`, writes the completion script to the
standard user directory, and updates your shell startup file when bash or zsh
needs it. Open a new terminal, or reload your shell, to start using completion.

You can also choose a shell explicitly:

```bash
altertable completion install zsh
altertable completion install fish
```

If you need a manual install, generate the script without writing files:

```bash
# bash
altertable completion generate bash > ~/.local/share/bash-completion/completions/altertable

# zsh
altertable completion generate zsh > ~/.local/share/zsh/site-functions/_altertable

# fish
altertable completion generate fish > ~/.config/fish/completions/altertable.fish
```

After a successful `altertable update` or `altertable upgrade`, the new CLI
regenerates installed Bash, Fish, and Zsh scripts that exactly match what the
previous CLI would install. The updater skips edited files, links, and missing
scripts. It leaves shell startup files alone. Reload your shell to pick up changes.

If your script is already stale, your old CLI predates automatic refresh, or you
upgrade outside the CLI (for example, with npm), run
`altertable completion install fish` once after upgrading. Substitute your shell
and use `--no-rc` to leave Bash or Zsh startup files alone. Back up any custom
edits first because an explicit install replaces the script.

Running bare `altertable completion` prints concise install and generation guidance.
Tab completion covers top-level commands, nested subcommands, command flags, and
global flags (`--json`, `--agent`, `--debug`). Regenerate or reinstall scripts
after upgrading the CLI.

---

## Global flags

These flags apply to every command and may be placed before or after commands:

| Flag                    | Description                                                                 |
| ----------------------- | --------------------------------------------------------------------------- |
| `--profile <name>`      | Use a named profile for this invocation                                     |
| `--json`                | Output raw JSON (machine-readable success; JSON error envelope on stderr)   |
| `--no-agent`            | Disable agent mode, including automatic detection                          |
| `--agent`               | Agent preset: structured JSON output, no pager, colors, or terminal styling |
| `--debug`, `-d`         | Enable debug output                                                         |
| `--connect-timeout <s>` | HTTP connect timeout in seconds (default: `30`)                             |
| `--read-timeout <s>`    | HTTP read timeout in seconds (default: `60`; `0` = unlimited for streams)   |

Per-request read timeout on `query`, `upload`, and `upsert`:

```bash
altertable query "SELECT * FROM analytics.main.orders ORDER BY created_at DESC" --read-timeout 180
altertable --read-timeout 120 query "SELECT * FROM analytics.main.events ORDER BY timestamp DESC"
altertable upload orders.parquet --to analytics.main.orders --mode overwrite --connect-timeout 10
altertable upsert users.csv --to analytics.main.users --key id --connect-timeout 10
```

Stream endpoints (lakehouse query streams) treat `--read-timeout 0` as unlimited once connected.

---

## Scripting

Agent mode also activates automatically when stdout is piped, a nonempty agent marker is present (`AI_AGENT`, `AGENT`, `CLAUDECODE`, `CODEX_CI`, `CODEX_SANDBOX`, `CODEX_THREAD_ID`, `CURSOR_AGENT`, `GEMINI_CLI`, `COPILOT_AGENT`, `COPILOT_CLI`, or `COPILOT_AGENT_SESSION_ID`), and neither `--json` nor `--format` was supplied. It uses the existing structured JSON preset. Automatic detection leaves explicit formats alone.

Use `--agent` to force the preset or `--no-agent` to disable it. `ALTERTABLE_AGENT_MODE=1` (or `true`) forces it on from the environment; `0` (or `false`) disables it. Flags take precedence over the environment, and `--no-agent` wins if both flags are supplied. Forcing agent mode retains the preset’s existing format restrictions, including incompatibility with API-native `--format` values. Commands such as `app dev` and `app build` stream subprocess output directly and do not support the JSON preset; use `--no-agent` when running them in a detected agent environment. They do not require an interactive terminal. For example:

```sh
ALTERTABLE_AGENT_MODE=1 altertable profile show
```

Use `--json` or `--agent` for machine-readable output. Command errors are JSON objects on stderr and leave stdout empty. Completed health checks are different: unhealthy `doctor` and `profile status` reports remain on stdout and exit `1` without an error envelope.

### Output tiers

With `--json`, success stdout follows one of three contracts:

1. **Raw API** — verbatim API response body (most `api *` commands).
2. **Normalized query** — `{ metadata, columns, rows }` from `query --json` or `query --agent` (stable scripting contract).
3. **CLI envelope** — CLI-shaped objects such as `{ catalogs: [...] }` from `catalog --json`, `{ profiles: [...] }` from `profile list --json`, or `{ profile, next_steps }` from `profile show --json`.

Human mode defaults management list/get output to tables unless `--format` is set.

### Exit codes

| Code | Meaning                                    |
| ---- | ------------------------------------------ |
| `0`  | Success                                    |
| `1`  | Unhealthy check or general CLI error       |
| `2`  | Authentication failed (HTTP 401)           |
| `3`  | Permission denied (HTTP 403)               |
| `4`  | Not found (HTTP 404)                       |
| `5`  | Conflict (HTTP 409)                        |
| `6`  | Validation error (HTTP 422)                |
| `7`  | Rate limited (HTTP 429)                    |
| `8`  | Server error (HTTP 5xx)                    |
| `9`  | Network or timeout error                   |
| `10` | Configuration error (missing credentials)  |

### Error envelope

JSON error objects on stderr have the following fields: `error` (always `true`), `code` (stable snake_case identifier), `message`, `exit_code`, and optional `details` and `status`.

Warnings also go to stderr, before any error. With `--json` or `--agent`, each is a one-line object with `warning` (always `true`), `code`, and `message`, so stderr holds one JSON object per line. Warning codes are `deprecated`, `insecure_tls`, `plaintext_secret_storage`, and `secret_in_argv`. A deprecated flag or command still works; the warning says what to use instead. Human status lines, such as credential refresh notices, are left out in JSON mode. `--debug` adds plain-text `[DEBUG]` lines and stack traces, so leave it off when parsing stderr.

```bash
if ! out=$(altertable --json profile show 2>err.json); then
  code=$(jq -r 'select(.error) | .exit_code' err.json)
  msg=$(jq -r 'select(.error) | .message' err.json)
  echo "Failed ($code): $msg" >&2
  exit "$code"
fi
echo "$out" | jq .
```

Without `--json`, errors are printed as `[ERROR] …` lines and warnings as `[WARN] …` lines on stderr.

---

## Development

See [DEVELOPMENT.md](DEVELOPMENT.md).

## License

MIT
