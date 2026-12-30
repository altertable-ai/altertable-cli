# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## Unreleased

### Added

- Draw a query result as a chart with `altertable query "SELECT …" --visualization spec.json --title "Daily revenue" --output revenue.html`. The CLI checks the JSON spec before running the query and writes one self-contained HTML file. Chart types include `world-map`, for amounts per country.
- Draw a chart on a dark page with `altertable query --visualization spec.json --theme dark`. Pages stay light by default.
- Run a query in a session time zone with `altertable query --timezone Europe/Paris`, so `date_trunc`, `time_bucket`, and other local-time functions use that zone instead of UTC. The CLI checks the IANA name before sending the query.
- List running queries with `altertable query list`.
- Monitor running queries with `altertable query top`: start time, elapsed time, progress, processed and estimated rows, compute size, worker, memory, disk, and client. Sort with `--sort elapsed|progress|rows|memory|disk`, and add `--watch` (`-w`) to refresh every second until Ctrl+C.
- Preview a single-file data app locally with `altertable app dev --file index.tsx`. The file's `defineDataApp` scope must match the selected profile, and queries run through the CLI's loopback proxy.
- Download a hosted data app's source with `altertable app pull APP-1`, to preview it with `app dev --file` and send it back with `app update`. It writes `index.tsx` by default, keeps an existing file unless `--force` is passed, and prints to stdout with `--file -`.
- Bundle a data app project into the single source file that `app validate`, `app publish`, and `app update` accept, with `altertable app bundle --dir ./my-app --out index.tsx`. It needs no separate Bun or Node.js, so a scheduled task can publish an app that you keep in Git.

### Changed

- Generate, preview, and upgrade data apps with data-app 0.87.0. New projects use the published starter with wide-screen layouts, view-bound widgets, a shared `app.ts` declaration, and a `maxAge` on each query, so previews cache results as hosts do; directory and file previews verify its scope statically. Page refreshes reload the whole page, and links can focus a single widget. `app lint --lakehouse` supports apps on both the new query-ID clients and earlier SQL clients. Upgrades preserve existing source and identity; source changes for breaking SDK releases remain author-owned.
- Raise the default `--connect-timeout` from 5 to 30 seconds, so queries that take a few seconds to start responding no longer time out.
- Timeout errors now name the CLI flag that fired, explain that the limit is client-side (the request may still be running on the server, and slow networks can cause it), and say how to raise it.
- Print warnings on stderr as `[WARN] …` lines, or with `--json` and `--agent` as one-line JSON objects with `warning`, `code`, and `message`, so stderr holds one JSON object per line. The warning about secrets passed on the command line now goes to stderr instead of stdout.

### Fixed

- Refresh unmodified Bash, Fish, and Zsh completions after `altertable update` so suggestions match the installed CLI.
- When no npm release is found, `altertable update` suggests `ALTERTABLE_UPDATE_SOURCE=github` instead of a `--source` flag that does not exist.
- Show `NULL` and empty values in full in narrow query result columns, instead of cutting them to the width of the column name.
- Show `INTERVAL` query values as text instead of right-aligned numbers.
- Reject configuration values that contain a line break instead of silently saving only the first line.
- `altertable doctor` accepts an organization-scoped identity whose `/whoami` response has no environment, instead of reporting an invalid response.
- Preserve query headers across blank response lines and show distinct values for duplicate SQL column labels. Reject blank SQL and empty output paths before sending the query, and preserve spaces in output filenames.
- Keep profile diagnostics usable when stored credential expiry dates are malformed or outside the supported date range.
- Render CSV from `altertable schema` and honor configured query display defaults when no override is supplied. Treat SQL after `--` as an operand and reject non-integer column widths.
- Report the response line for lakehouse query errors and restore the terminal promptly when `query top --watch` is interrupted.
- Reject malformed data-app slugs and return an authorization error for malformed preview tokens.
- Use standard retry backoff when a server sends a malformed `Retry-After` delay.
- Cancel queries with `altertable query cancel <QUERY-ID>` alone, as the API now does. `--session-id` is no longer required; it is deprecated, hidden from help, and ignored with a `deprecated` warning.
- Print a JSON result on stdout for `profile configure` with credential flags and for `logout` under `--json` or `--agent`, instead of human text. For example, `profile configure` prints `{ configured, profile, saved, environment }` and `logout` prints `{ cleared, kept_profile, removed_profiles }`. Status lines such as the credential refresh notice are no longer written to stderr in JSON mode.
- Keep generated data app identities formatted when organization names contain apostrophes or quotation marks, so the first `app lint` passes.
- Document the Windows PowerShell installation path, including Bun's native installer and the `bun.exe` requirement for npm launchers.
- Store Windows credentials in the current user's Credential Manager by default, migrate existing file credentials after successful native storage, and fail closed on vault errors with the cause and how to opt out. `ALTERTABLE_SECRET_BACKEND=file` keeps the file backend, for example in CI.
- Stop queries that run longer than 6 minutes from failing with `Request failed (network error): … (The operation timed out.)`. `--read-timeout` is now the only limit on query streams, and `0` means no limit.

- Keep the TypeScript manifest compiler out of CLI downloads by installing it with the cached single-file preview runtime.

- Complete stdin-based credential configuration before exiting on Windows.

- Keep profiles and credentials in the user's home directory when `HOME` is unset, and reject relative config and shell-completion directory settings.
- Read file-backed credentials on Windows without applying Unix permission checks.

If credentials were saved inside a project, sign in again after upgrading and revoke any exposed credentials.

- Honor explicit read timeouts for streamed queries and preserve primary transport or write errors when export file finalization also fails.

- Cancel native query exports when output writes fail, and count blank lines consistently in buffered and streamed query parse errors.

- Query engine error records now fail human/table, Markdown, JSON, and agent output with the engine message instead of a success summary. Lakehouse HTTP errors preserve plain-text details, and interrupted streams report network errors consistently. CSV, JSONL, and Parquet exports can contain partial output on failure; check the exit status before consuming them. A server socket closure without an error body cannot expose the engine's message.

### Changed

- Use the published 0.72.0 manifest extractor and Bun preview server for single-file data app development; align starter and browser-test packages at 0.72.0.

- Generate data apps with the split core, React, and Bun packages at 0.71.0; keep declared data-app packages aligned during upgrades.

- Update generated data apps and fixtures to `@altertable/data-app` 0.69.0.
- Include a starter server example for previewing single-file data apps with the Bun preview API.

- Make CLI updates easier to scan with styled version summaries, explicit upgrade/reinstall/downgrade messages, and release notes, issue, and commit-log links.

- Generate and upgrade local data apps with `@altertable/data-app` 0.68.0, using app declarations and registered SQL parameters.

## [1.21.0](https://github.com/altertable-ai/altertable-cli/compare/v1.20.0...v1.21.0) (2026-12-30)


### Features

* **app:** adopt data-app SDK 0.87.0 ([#220](https://github.com/altertable-ai/altertable-cli/issues/220)) ([efbcdd5](https://github.com/altertable-ai/altertable-cli/commit/efbcdd5e82287f90ae370398b9d2420f992184a7))

## [1.20.0](https://github.com/altertable-ai/altertable-cli/compare/v1.19.0...v1.20.0) (2026-12-29)


### Features

* **app:** add app bundle for single-file hosted apps ([#218](https://github.com/altertable-ai/altertable-cli/issues/218)) ([be4636f](https://github.com/altertable-ai/altertable-cli/commit/be4636f221ad08eeb23aeea40763e93994e34981))

## [1.19.0](https://github.com/altertable-ai/altertable-cli/compare/v1.18.0...v1.19.0) (2026-12-23)


### Features

* **app:** adopt data-app SDK 0.86.0 ([#216](https://github.com/altertable-ai/altertable-cli/issues/216)) ([e985dfb](https://github.com/altertable-ai/altertable-cli/commit/e985dfb03d22bbef95225afb63e5a834f83a7217))
* **query:** add --theme light|dark to chart pages ([#214](https://github.com/altertable-ai/altertable-cli/issues/214)) ([f0ac524](https://github.com/altertable-ai/altertable-cli/commit/f0ac52498c5cfb1dcec3677cf178a0cabf3001bd))

## [1.18.0](https://github.com/altertable-ai/altertable-cli/compare/v1.17.0...v1.18.0) (2026-12-22)


### Features

* **app:** adopt data-app SDK 0.82.1 ([#197](https://github.com/altertable-ai/altertable-cli/issues/197)) ([a202033](https://github.com/altertable-ai/altertable-cli/commit/a20203332c76bacaf2811bbe2a7e7a8c7a8213e6))
* **app:** adopt data-app SDK 0.83.0 ([#199](https://github.com/altertable-ai/altertable-cli/issues/199)) ([7f705e5](https://github.com/altertable-ai/altertable-cli/commit/7f705e5cd1155ca5ae60e364b20f6eb3c11d583c))
* **app:** adopt data-app SDK 0.84.0 ([#205](https://github.com/altertable-ai/altertable-cli/issues/205)) ([b213a52](https://github.com/altertable-ai/altertable-cli/commit/b213a520d97b86137052dac49874f8836d88dab7))
* **cli:** declare deprecations and keep JSON output parseable ([#203](https://github.com/altertable-ai/altertable-cli/issues/203)) ([56b770b](https://github.com/altertable-ai/altertable-cli/commit/56b770b6eb28ba3a1dd25941737147a3707d7a27))
* **query:** add --timezone to run statements in a session time zone ([#210](https://github.com/altertable-ai/altertable-cli/issues/210)) ([efa4ffa](https://github.com/altertable-ai/altertable-cli/commit/efa4ffa21cb269fb4ad1dd5ab72dd2693bb698b3))
* **query:** draw results as charts with --visualization ([#213](https://github.com/altertable-ai/altertable-cli/issues/213)) ([2d16d1d](https://github.com/altertable-ai/altertable-cli/commit/2d16d1d892e20f46c1aef3dab2a49dc2916c1797))


### Bug Fixes

* **deps:** patch vulnerable development dependencies ([#200](https://github.com/altertable-ai/altertable-cli/issues/200)) ([67cd6e5](https://github.com/altertable-ai/altertable-cli/commit/67cd6e527459ff1a61f585c346bc8c1dbc526584))
* **query:** cancel queries by id alone ([#201](https://github.com/altertable-ai/altertable-cli/issues/201)) ([d26ca0f](https://github.com/altertable-ai/altertable-cli/commit/d26ca0f95bfd5da32d40ce566103b44144ef588e))
* **update:** refresh unmodified shell completions after CLI upgrades ([#208](https://github.com/altertable-ai/altertable-cli/issues/208)) ([2e9e2a7](https://github.com/altertable-ai/altertable-cli/commit/2e9e2a758b928053d2f19d1a1dc06062dd4df369))

## [1.17.0](https://github.com/altertable-ai/altertable-cli/compare/v1.16.0...v1.17.0) (2026-12-01)


### Features

* **app:** add pull command to download a data app's source ([#195](https://github.com/altertable-ai/altertable-cli/issues/195)) ([2be218b](https://github.com/altertable-ai/altertable-cli/commit/2be218b79e3ea391c5e478f2c23d5fe849bd8c8a))
* **app:** adopt data-app SDK 0.81.0 ([#194](https://github.com/altertable-ai/altertable-cli/issues/194)) ([df2c02e](https://github.com/altertable-ai/altertable-cli/commit/df2c02e16f1768ebcae58097610a845c60fdbd1c))

## [1.16.0](https://github.com/altertable-ai/altertable-cli/compare/v1.15.1...v1.16.0) (2026-11-23)


### ⚠ BREAKING CHANGES

* **app:** Local app dev and lint require a shared literal app.ts instead of app.json. Existing projects must adapt their own declaration, operations, and local server to SDK 0.78; package upgrade preserves source and does not perform that migration.

### Features

* **app:** adopt data-app SDK 0.79.0 ([#191](https://github.com/altertable-ai/altertable-cli/issues/191)) ([5455194](https://github.com/altertable-ai/altertable-cli/commit/545519405c36eb9e2b7140bffa54c9a376c418f6))
* **app:** scaffold data apps from published SDK examples ([#187](https://github.com/altertable-ai/altertable-cli/issues/187)) ([97fa08b](https://github.com/altertable-ai/altertable-cli/commit/97fa08b3610bc87d97315efa5ce08d141424375f))


### Bug Fixes

* **cli:** preserve query results and tolerate invalid profile expiries ([#192](https://github.com/altertable-ai/altertable-cli/issues/192)) ([ad550d5](https://github.com/altertable-ai/altertable-cli/commit/ad550d56075afd55a1cb45efabaaf5d58c0e57fc))
* **cli:** restore query output and simplify request handling ([#189](https://github.com/altertable-ai/altertable-cli/issues/189)) ([2895b25](https://github.com/altertable-ai/altertable-cli/commit/2895b259bf76e4434f47123bb4527c638b4fd892))
* **config:** store Windows secrets in Credential Manager ([#182](https://github.com/altertable-ai/altertable-cli/issues/182)) ([8403a07](https://github.com/altertable-ai/altertable-cli/commit/8403a07bc57d6befc383d081666459f1c903aa7f))


### Miscellaneous Chores

* release 1.16.0 ([#188](https://github.com/altertable-ai/altertable-cli/issues/188)) ([1de319d](https://github.com/altertable-ai/altertable-cli/commit/1de319dcc52f98f144c55f4ac0a5846f7bb795b8))

## [1.15.1](https://github.com/altertable-ai/altertable-cli/compare/v1.15.0...v1.15.1) (2026-11-08)


### Bug Fixes

* **update:** give binary downloads their own timeout and keep failure causes ([#184](https://github.com/altertable-ai/altertable-cli/issues/184)) ([98804ab](https://github.com/altertable-ai/altertable-cli/commit/98804ab1021f2652d8263ab8800c080ebcd9e198))

## [1.15.0](https://github.com/altertable-ai/altertable-cli/compare/v1.14.0...v1.15.0) (2026-11-08)


### Features

* **query:** add `query top` to monitor running queries ([#179](https://github.com/altertable-ai/altertable-cli/issues/179)) ([81ed29e](https://github.com/altertable-ai/altertable-cli/commit/81ed29e56400628e0b02011d0b085adcf9b941c6))

## [1.14.0](https://github.com/altertable-ai/altertable-cli/compare/v1.13.3...v1.14.0) (2026-11-05)


### Features

* **query:** list running queries ([#177](https://github.com/altertable-ai/altertable-cli/issues/177)) ([55f67fb](https://github.com/altertable-ai/altertable-cli/commit/55f67fbcdbe09134e8362b7e7c0dfac5242f7145))

## [1.13.3](https://github.com/altertable-ai/altertable-cli/compare/v1.13.2...v1.13.3) (2026-11-02)


### Bug Fixes

* **http:** raise default connect timeout and explain CLI timeouts ([#175](https://github.com/altertable-ai/altertable-cli/issues/175)) ([df2542f](https://github.com/altertable-ai/altertable-cli/commit/df2542f65e9e49acd3e9aff63a3be5572831f881))

## [1.13.2](https://github.com/altertable-ai/altertable-cli/compare/v1.13.1...v1.13.2) (2026-10-22)


### Bug Fixes

* **http:** stop long queries from failing after 6 minutes ([#169](https://github.com/altertable-ai/altertable-cli/issues/169)) ([b69e6aa](https://github.com/altertable-ai/altertable-cli/commit/b69e6aab4d99d066e865fa17dfcd1f3d39bef9fb))

## [1.13.1](https://github.com/altertable-ai/altertable-cli/compare/v1.13.0...v1.13.1) (2026-10-21)


### Bug Fixes

* **app:** keep TypeScript out of CLI release bundles ([#167](https://github.com/altertable-ai/altertable-cli/issues/167)) ([dc8fb6b](https://github.com/altertable-ai/altertable-cli/commit/dc8fb6b1a4867a1b9040400429f7ee0158808489))
* **release:** prepare release PRs after draft publication ([#166](https://github.com/altertable-ai/altertable-cli/issues/166)) ([58b23a2](https://github.com/altertable-ai/altertable-cli/commit/58b23a23ff735bdee7208dafa976b13de4a905f0))

## [1.13.0](https://github.com/altertable-ai/altertable-cli/compare/v1.12.0...v1.13.0) (2026-10-20)


### Features

* **app:** adopt split data-app packages ([#160](https://github.com/altertable-ai/altertable-cli/issues/160)) ([7725d45](https://github.com/altertable-ai/altertable-cli/commit/7725d4566cd9dfcb521d008d4868c0c23c1223fc))
* **apps:** preview single-file data apps with app dev --file ([#141](https://github.com/altertable-ai/altertable-cli/issues/141)) ([7dbc130](https://github.com/altertable-ai/altertable-cli/commit/7dbc130a0e4d3b1894eee1c5cacb049a804b0357))
* **query:** read SQL from [@file](https://github.com/file) or stdin (@-) ([#163](https://github.com/altertable-ai/altertable-cli/issues/163)) ([1b0a5e9](https://github.com/altertable-ai/altertable-cli/commit/1b0a5e97c1c6e039d06145ad3414d4648abb69f3))


### Bug Fixes

* **config:** keep credential storage independent of working directories ([#158](https://github.com/altertable-ai/altertable-cli/issues/158)) ([4902463](https://github.com/altertable-ai/altertable-cli/commit/4902463ee7d9ff46471e97c25eccd412d54a32d1))
* **query:** surface engine errors and preserve stream failures ([#159](https://github.com/altertable-ai/altertable-cli/issues/159)) ([f892be8](https://github.com/altertable-ai/altertable-cli/commit/f892be85e102201d54f8f7b8406305ad6acf5fe5))

## [1.12.0](https://github.com/altertable-ai/altertable-cli/compare/v1.11.0...v1.12.0) (2026-10-18)


### Features

* **app:** update data app examples to 0.69.0 ([#144](https://github.com/altertable-ai/altertable-cli/issues/144)) ([6d2b52e](https://github.com/altertable-ai/altertable-cli/commit/6d2b52e3c2c336a00cfac83df4a02bd58498f2ec))
* **app:** update data-app consumers to 0.70.0 ([#146](https://github.com/altertable-ai/altertable-cli/issues/146)) ([60c8d26](https://github.com/altertable-ai/altertable-cli/commit/60c8d26793aceeef4515b101f85a012937da7319))
* **cli:** automatically detect coding agents ([#145](https://github.com/altertable-ai/altertable-cli/issues/145)) ([6049d7e](https://github.com/altertable-ai/altertable-cli/commit/6049d7e86ef2578cb2aa30c1b437cebd66ad5491))
* **update:** clarify installation progress and release guidance ([#142](https://github.com/altertable-ai/altertable-cli/issues/142)) ([bf8ac8e](https://github.com/altertable-ai/altertable-cli/commit/bf8ac8e8de75ad4b9ab7b8623d1e5bd478244511))

## [1.11.0](https://github.com/altertable-ai/altertable-cli/compare/v1.10.1...v1.11.0) (2026-10-13)


### Features

* **apps:** migrate local apps to data-app 0.68.0 ([#136](https://github.com/altertable-ai/altertable-cli/issues/136)) ([c2cf6c5](https://github.com/altertable-ai/altertable-cli/commit/c2cf6c58c8fa00bc11d24462e3a82157a7e971a3))

## [1.10.1](https://github.com/altertable-ai/altertable-cli/compare/v1.10.0...v1.10.1) (2026-10-12)


### Bug Fixes

* **apps:** stop sending --queries when publishing data apps ([#137](https://github.com/altertable-ai/altertable-cli/issues/137)) ([5e6ba5b](https://github.com/altertable-ai/altertable-cli/commit/5e6ba5b2be781edb72d5ef853cb0ea13e7fbafcb))

## [1.10.0](https://github.com/altertable-ai/altertable-cli/compare/v1.9.1...v1.10.0) (2026-10-08)


### Features

* **data-app:** add commands to validate, publish, and update data apps from files ([#131](https://github.com/altertable-ai/altertable-cli/issues/131)) ([439444b](https://github.com/altertable-ai/altertable-cli/commit/439444bd4fa41035ad489d5943336380b68460f7))


### Bug Fixes

* **data-app:** upgrade CLI starter and fixtures to v0.66.0 ([#130](https://github.com/altertable-ai/altertable-cli/issues/130)) ([503ed70](https://github.com/altertable-ai/altertable-cli/commit/503ed702af198e5d20ab0c0482604975a4c76b1a))

## [1.9.1](https://github.com/altertable-ai/altertable-cli/compare/v1.9.0...v1.9.1) (2026-10-02)

### Changed

- Update generated and upgraded data apps to `@altertable/data-app` 0.65.0.

## [1.9.0](https://github.com/altertable-ai/altertable-cli/compare/v1.8.0...v1.9.0) (2026-10-01)


### Features

* **apps:** package the data app runtime as an npm dependency ([#124](https://github.com/altertable-ai/altertable-cli/issues/124)) ([bd807c1](https://github.com/altertable-ai/altertable-cli/commit/bd807c1c7ab3c67840a722e55860528271487017))


### Bug Fixes

* **release:** include publication helper in recovery checkout ([#123](https://github.com/altertable-ai/altertable-cli/issues/123)) ([2a7b2dc](https://github.com/altertable-ai/altertable-cli/commit/2a7b2dc8588c8d53adb53efce1a6c1a5311ff2ca))
* **release:** recover assetless v1.8.0 release ([#121](https://github.com/altertable-ai/altertable-cli/issues/121)) ([bdf930f](https://github.com/altertable-ai/altertable-cli/commit/bdf930fb2a224560ce8bff2fba509f97ad500e21))

## [1.8.0](https://github.com/altertable-ai/altertable-cli/compare/v1.7.0...v1.8.0) (2026-09-29)


### Features

* **cli:** introduce local data apps ([#118](https://github.com/altertable-ai/altertable-cli/issues/118)) ([255106c](https://github.com/altertable-ai/altertable-cli/commit/255106c8702ae886443bdfa3f465b4098fca14aa))
* **login:** let users choose an org and env before browser login ([#117](https://github.com/altertable-ai/altertable-cli/issues/117)) ([8a4bea3](https://github.com/altertable-ai/altertable-cli/commit/8a4bea3f4efc99ff1bf42ab83728739520fdccbd))

## [1.7.0](https://github.com/altertable-ai/altertable-cli/compare/v1.6.2...v1.7.0) (2026-09-17)


### Features

* add `login --service-account` and `logout --except-current` ([#109](https://github.com/altertable-ai/altertable-cli/issues/109)) ([a6a1d34](https://github.com/altertable-ai/altertable-cli/commit/a6a1d347fa68a93b5def5a563f8f57d278a53a16))

## [1.6.2](https://github.com/altertable-ai/altertable-cli/compare/v1.6.1...v1.6.2) (2026-09-16)


### Bug Fixes

* make authentication remediation safe for headless use ([#103](https://github.com/altertable-ai/altertable-cli/issues/103)) ([f3336a0](https://github.com/altertable-ai/altertable-cli/commit/f3336a0c62c19baefddb58b13d34e9c74e21d5f0))
* **release:** restore macOS 27 binary compatibility ([#108](https://github.com/altertable-ai/altertable-cli/issues/108)) ([de05fd0](https://github.com/altertable-ai/altertable-cli/commit/de05fd0b18eaa53cd3b28e00ff680f236fe53c61))
* return unhealthy exit statuses for diagnostic commands ([#104](https://github.com/altertable-ai/altertable-cli/issues/104)) ([96a8474](https://github.com/altertable-ai/altertable-cli/commit/96a8474b172b966974a638237b6aae332cdc03d3))

## [1.6.1](https://github.com/altertable-ai/altertable-cli/compare/v1.6.0...v1.6.1) (2026-08-21)


### Bug Fixes

* upgrade Bun to 1.4.0 ([#100](https://github.com/altertable-ai/altertable-cli/issues/100)) ([95bad44](https://github.com/altertable-ai/altertable-cli/commit/95bad44c3f1a6a0218ffeee310474a06cd3acf89))

## [1.6.0](https://github.com/altertable-ai/altertable-cli/compare/v1.5.1...v1.6.0) (2026-08-03)


### Features

* allow to ignore SSL errors (development) ([#95](https://github.com/altertable-ai/altertable-cli/issues/95)) ([2b144af](https://github.com/altertable-ai/altertable-cli/commit/2b144afcfa11c4efab4e8e25ad91bb14dbaebf24))

## [1.5.1](https://github.com/altertable-ai/altertable-cli/compare/v1.5.0...v1.5.1) (2026-07-30)


### Bug Fixes

* **compute_size:** avoid parsing the compute size and trust the API to do it ([#92](https://github.com/altertable-ai/altertable-cli/issues/92)) ([e9130c5](https://github.com/altertable-ai/altertable-cli/commit/e9130c5e6dfd7854166234f4f67cbcebd63ac3da))

## [1.5.0](https://github.com/altertable-ai/altertable-cli/compare/v1.4.0...v1.5.0) (2026-07-27)


### Features

* **docs:** generate versioned CLI reference contract ([#90](https://github.com/altertable-ai/altertable-cli/issues/90)) ([15bc1f4](https://github.com/altertable-ai/altertable-cli/commit/15bc1f48cf06b5333aad4b264b3108edd13b521b))
* **query:** implement a few missing and useless options + fix `query show` ([#89](https://github.com/altertable-ai/altertable-cli/issues/89)) ([137ef20](https://github.com/altertable-ai/altertable-cli/commit/137ef20e5c6e1491308572bb8791022448d79d16))

## [1.4.0](https://github.com/altertable-ai/altertable-cli/compare/v1.3.0...v1.4.0) (2026-07-24)


### Features

* add `doctor` command for CLI diagnostics ([#79](https://github.com/altertable-ai/altertable-cli/issues/79)) ([57b1440](https://github.com/altertable-ai/altertable-cli/commit/57b14404f0e137541a43ca18886f7638aea8b835))
* **cli:** simplify the command API surface area ([#75](https://github.com/altertable-ai/altertable-cli/issues/75)) ([f3a1d4d](https://github.com/altertable-ai/altertable-cli/commit/f3a1d4d53452febcb9cf3bcf0d5d01ef9790a2ed))


### Bug Fixes

* **ci:** enable shell completion verification ([#77](https://github.com/altertable-ai/altertable-cli/issues/77)) ([db7c52f](https://github.com/altertable-ai/altertable-cli/commit/db7c52ff851eb8443a78949d994987938472e813))
* clarify duckdb command requirements and isolate env/profile config ([#84](https://github.com/altertable-ai/altertable-cli/issues/84)) ([b5f6208](https://github.com/altertable-ai/altertable-cli/commit/b5f6208da7c0c14c1afe6a3753693a604d7c5d57))
* harden transport, JSON fidelity, and profile recovery ([#80](https://github.com/altertable-ai/altertable-cli/issues/80)) ([facdf90](https://github.com/altertable-ai/altertable-cli/commit/facdf901b850dea99e7684ce6f6af0c47d61dde7))
* keep COMMANDS.md version in sync with release-please ([#87](https://github.com/altertable-ai/altertable-cli/issues/87)) ([cbb8d65](https://github.com/altertable-ai/altertable-cli/commit/cbb8d65a5574d18111733ab92f5b0a03a973e492))

## [1.3.0](https://github.com/altertable-ai/altertable-cli/compare/v1.2.0...v1.3.0) (2026-07-16)


### Features

* **update:** simplify `update` command behavior and API ([#64](https://github.com/altertable-ai/altertable-cli/issues/64)) ([310acdf](https://github.com/altertable-ai/altertable-cli/commit/310acdf0be659100e06ed016aa58d7b518d6631a))


### Bug Fixes

* **cli:** ignore unrelated Altertable environment variables ([#67](https://github.com/altertable-ai/altertable-cli/issues/67)) ([8fe9041](https://github.com/altertable-ai/altertable-cli/commit/8fe9041bf4af2695e2373c9873afe61ae64a4f19))
* **release:** checkout merge commit for draft release verification ([#58](https://github.com/altertable-ai/altertable-cli/issues/58)) ([988c95d](https://github.com/altertable-ai/altertable-cli/commit/988c95d922c8efcc4fe78e3d4edfd7f827fa6dc0))
* **release:** run recovery with current publication code ([#63](https://github.com/altertable-ai/altertable-cli/issues/63)) ([eab2c4a](https://github.com/altertable-ai/altertable-cli/commit/eab2c4a09164f0da75b1a6a08021f50146c64287))

## [Unreleased]

### Fixed

- Make first-run authentication guidance safe for agents and non-interactive shells, and keep configuration errors concise and readable.
- Simplify `altertable update` to install by default, add `--check` mode, preserve inherited global flags, resolve compiled self-update paths safely, and verify source-checkout updates through the package manager's global binary.
- Return exit code `1` for unhealthy `doctor` and `profile status` reports while preserving complete stdout output, and add actionable next steps to empty or partial `profile show` results.

## [1.2.0](https://github.com/altertable-ai/altertable-cli/compare/v1.1.0...v1.2.0) (2026-07-15)


### Features

* **cli:** redesign help across command tree ([#53](https://github.com/altertable-ai/altertable-cli/issues/53)) ([e35c2fe](https://github.com/altertable-ai/altertable-cli/commit/e35c2fe474050c9a8c354b30138b27e45f297f3c))
* **release:** centralize and harden artifact publishing ([#55](https://github.com/altertable-ai/altertable-cli/issues/55)) ([8db771a](https://github.com/altertable-ai/altertable-cli/commit/8db771a0515927bde31fb5c7b8a8d056051897e9))


### Bug Fixes

* forbid profile commands when config is env set ([#48](https://github.com/altertable-ai/altertable-cli/issues/48)) ([63a5fc4](https://github.com/altertable-ai/altertable-cli/commit/63a5fc40718dc8a9d3b9155adf94a16c7496b6fc))
* sync --version output and wire release-please marker ([#50](https://github.com/altertable-ai/altertable-cli/issues/50)) ([a3e86e8](https://github.com/altertable-ai/altertable-cli/commit/a3e86e818aa7737e5fbf746425cf64d0eb30ad34))
* **updater:** make CLI updates resilient and actionable ([#52](https://github.com/altertable-ai/altertable-cli/issues/52)) ([5d0c0af](https://github.com/altertable-ai/altertable-cli/commit/5d0c0af511fb1c63fd6f55daf972b8c029d0f5c9))

## [1.1.0](https://github.com/altertable-ai/altertable-cli/compare/v1.0.0...v1.1.0) (2026-07-10)


### Features

* allow to attach all available catalogs ([#44](https://github.com/altertable-ai/altertable-cli/issues/44)) ([d3b42c2](https://github.com/altertable-ai/altertable-cli/commit/d3b42c29b1e3403930e9f7e64237d2190ffcc3b8))


### Bug Fixes

* harden profile reuse and uniformize profile display and reuse ([#45](https://github.com/altertable-ai/altertable-cli/issues/45)) ([23ca8f1](https://github.com/altertable-ai/altertable-cli/commit/23ca8f1eadad316bbeab1f7ffab8166731c68a36))
* **release:** narrow release workflow to published tags ([#40](https://github.com/altertable-ai/altertable-cli/issues/40)) ([f224328](https://github.com/altertable-ai/altertable-cli/commit/f224328f3e70b137c5cfbcdc5790b8031cfde71c))
* subsequent login mixing current profile ([#46](https://github.com/altertable-ai/altertable-cli/issues/46)) ([992aaee](https://github.com/altertable-ai/altertable-cli/commit/992aaeeee25a2d1c7d548525a0ffeddbd115d40a))

## [1.0.0] - 2026-07-09

First public release of the Altertable CLI: a production-ready terminal for querying
Altertable lakehouses, managing control-plane resources, and operating reliably from
developer laptops, CI jobs, and agent workflows.

### Highlights

- One CLI for both Altertable planes: lakehouse SQL/data movement and management REST operations.
- Profile-first authentication with browser OAuth, API keys, lakehouse credentials, and explicit environment targeting.
- Human-friendly output by default, with stable JSON envelopes and `--agent` mode for automation.
- Self-update, shell completion, prebuilt release binaries, npm provenance, release asset checksums, and supply-chain attestation from day one.

### Added

#### Installation, updates, and automation

- Primary installer at `install.altertable.ai` for the default CLI install path.
- Prebuilt release binaries for macOS Apple Silicon, macOS Intel, Linux x64, and Linux ARM64, plus `checksums.txt`.
- npm package `@altertable/cli` with an `altertable` executable backed by a Bun bundle.
- `altertable update` with npm and GitHub release discovery, automatic update notices, cache controls, and origin-aware install flows for package-manager and native binary installs.
- Global flags for automation and diagnostics: `--json`, `--agent`, `--debug`, `--no-color`, `--profile`, `--connect-timeout`, and `--read-timeout`.
- Shell completion generation and installers for bash, zsh, and fish.
- Stable process exit codes, structured error envelopes, URL linkification, terminal styling controls, and pager-aware human output.

#### Profiles, configuration, and authentication

- `profile --configure` interactive wizard and non-interactive flags for setting management API keys, lakehouse credentials, endpoint overrides, and environment names.
- Browser OAuth login with PKCE via `login`, profile-aware token storage, `logout`, and automatic lakehouse credential provisioning for OAuth sessions.
- Dual-plane credential model: management API keys or OAuth Bearer tokens for the control plane, and HTTP Basic credentials for lakehouse APIs.
- Named profiles with `profile create`, `profile list`, `profile show`, `profile status`, `profile use`, `profile switch`, `profile current`, `profile env`, `profile direnv`, `profile rename`, and `profile delete`.
- Profile selection precedence for one-off commands, shell environments, and persisted active profiles.
- Secret input from stdin for API keys and passwords, macOS Keychain support when available, and file-backed credential storage with restricted permissions otherwise.
- HTTPS-by-default endpoint policy with explicit localhost support and `--allow-insecure-http` for intentional HTTP overrides.

#### Lakehouse (data plane)

- `query` for running SQL with positional statements, human layouts (`auto`, `table`, `line`), serialized output (`human`, `json`, `csv`, `markdown`), column selection, max-width controls, query IDs, session IDs, and pager controls.
- `query show` and `query cancel` for inspecting and cancelling running queries.
- `append` and `append status` for inserting JSON rows asynchronously or synchronously and polling append task state.
- `upload` for streaming local files into tables with create, append, and overwrite modes.
- `upsert` for file-based primary-key matching and row replacement.
- `schema` for listing schemas, tables, views, and columns in a lakehouse catalog.
- `duckdb` for opening a local DuckDB shell attached to an Altertable lakehouse catalog.
- Streaming NDJSON response handling, readable table rendering, line-layout fallback, markdown output, CSV output, and timeout controls tuned for long-running data operations.

#### Management (control plane)

- `profile show` and `profile status` for the active context, environment, authenticated identity, credential state, endpoint overrides, and verification results.
- `catalogs list` and `catalogs create` for managing Altertable catalogs in the current environment.
- `api` management REST invoker with method subcommands, bare-path `GET`, inferred `POST` when fields or bodies are supplied, `-X/--method` overrides, typed `-F/--field`, raw `-f/--raw-field`, JSON bodies, file bodies, stdin bodies, and environment path substitution.
- `api routes` for discovering operations from the bundled OpenAPI spec, including operation-specific route details and path parameters.
- `api spec` for printing the bundled management OpenAPI document as YAML or JSON.
- Generated OpenAPI operation metadata and conformance tests to keep CLI routing aligned with the shipped management API spec.

### Changed

- Release automation publishes the npm package with provenance, attests GitHub release assets, uploads checksummed binaries, and builds against a pinned Bun runtime.
- CI runs type checking, linting, formatting, OpenAPI generation drift checks, unit tests with coverage, package dry-run checks, and native binary smoke tests for released targets.
- Supply-chain coverage includes Dependabot, CodeQL, dependency review, pinned GitHub Actions, and release asset attestations.
