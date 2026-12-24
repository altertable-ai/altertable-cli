import { beforeAll, describe, expect, test } from "bun:test";
import { VERSION } from "../cli/src/version.ts";
import { createTestWorkspace, type TestWorkspace } from "./helpers.ts";
import { jsonMock } from "./mock-http.ts";

const statusMocks = {
  auth: [jsonMock("GET", "/whoami", { error: "invalid key" }, 401)],
  forbidden: [jsonMock("GET", "/whoami", { error: "forbidden" }, 403)],
  rate: [jsonMock("GET", "/whoami", { error: "rate limited" }, 429)],
  server: [jsonMock("GET", "/whoami", { error: "internal server error" }, 500)],
  missing: [jsonMock("GET", "/environments/production/connections/missing", { error: "not found" }, 404)],
  conflict: [jsonMock("POST", "/service_accounts", { error: "conflict" }, 409)],
  validation: [jsonMock("POST", "/service_accounts", { error: "validation failed" }, 422)],
};

describe("scriptable exit codes and JSON errors", () => {
  let workspace: TestWorkspace;

  beforeAll(async () => {
    workspace = await createTestWorkspace({
      ALTERTABLE_API_KEY: "atm_test",
      ALTERTABLE_ENV: "production",
    });
  });

  // The workspace is configured through env vars (ALTERTABLE_API_KEY/ENV), so the
  // active identity is the reserved `_from_env` pseudo-profile.
  test("--json profile show exits 0 and prints structured success JSON", async () => {
    const result = await workspace.runCommand("altertable --json profile show");

    expect(result.exitCode).toBe(0);
    expect(result.stderr).toBe("");
    expect(JSON.parse(result.stdout).profile.name).toBe("_from_env");
  });

  test("ignores unrelated Altertable workflow variables", async () => {
    const result = await workspace.runCommand("altertable --json profile show", {
      env: {
        ALTERTABLE_CATALOG: "analytics",
        ALTERTABLE_SCHEMA: "reporting",
        ALTERTABLE_TABLE: "events",
      },
    });

    expect(result.exitCode).toBe(0);
    expect(result.stderr).toBe("");
    expect(JSON.parse(result.stdout).profile.name).toBe("_from_env");
  });

  test("a pipe reader that stops early is not an error", async () => {
    await workspace.setupMockHttp([
      { urlPattern: "/query", method: "POST", body: `id\n${"1234567\n".repeat(200_000)}` },
    ]);
    const result = await workspace.runCommand(
      "altertable query 'SELECT 1' --format csv | head -1; exit ${PIPESTATUS[0]}",
      { env: { ALTERTABLE_BASIC_AUTH_TOKEN: "dGVzdDp0ZXN0" } },
    );

    expect(result).toEqual({ exitCode: 0, stdout: "id\n", stderr: "" });
  });

  test.each(["--help", "--version"])("%s bypasses environment validation", async (flag) => {
    const result = await workspace.runCommand(`altertable ${flag}`, {
      env: { ALTERTABLE_UPDATE_SOURCE: "gitlab" },
    });

    expect(result.exitCode).toBe(0);
    expect(result.stderr).toBe("");
    expect(result.stdout.length).toBeGreaterThan(0);
  });

  test("help applies anywhere before the option separator, version only on its own", async () => {
    const bare = await workspace.runCommand("altertable");
    expect(bare.exitCode).toBe(0);
    expect(bare.stdout).toContain("altertable <command> [flags]");

    const nested = await workspace.runCommand("altertable query -h -- 'SELECT 1'");
    expect(nested.exitCode).toBe(0);
    expect(nested.stdout).toContain("altertable query [flags] <STATEMENT>");

    const literal = await workspace.runCommand("altertable completion generate -- --help");
    expect(literal.exitCode).toBe(1);
    expect(literal.stderr).toContain("Unsupported shell: --help");

    const version = await workspace.runCommand("altertable query --version");
    expect(version.exitCode).toBe(1);
    expect(version.stderr).toContain("--version is only valid at the command root.");
  });

  test("a subcommand-only group shows its help when invoked alone", async () => {
    const human = await workspace.runCommand("altertable app");
    expect(human.exitCode).toBe(0);
    expect(human.stderr).toBe("");
    expect(human.stdout).toContain("altertable app create|dev|build|lint|upgrade");
    expect(human.stdout).toContain("Use altertable app <command> --help");

    const structured = await workspace.runCommand("altertable --json app");
    expect(structured.exitCode).toBe(0);
    expect(structured.stderr).toBe("");
    expect(JSON.parse(structured.stdout)).toMatchObject({
      command: "altertable app",
      subcommands: expect.arrayContaining([expect.objectContaining({ name: "create" })]),
    });
  });

  test.each([
    ["auth", statusMocks.auth, "altertable api /whoami --json", 2, "auth_failed"],
    ["not found", statusMocks.missing, "altertable api /environments/production/connections/missing --json", 4, undefined],
    ["forbidden", statusMocks.forbidden, "altertable api /whoami --json", 3, "forbidden"],
    ["conflict", statusMocks.conflict, "altertable api /service_accounts -f label=dup --json", 5, "conflict"],
    ["rate limit", statusMocks.rate, "altertable api /whoami --json", 7, "rate_limited"],
    ["validation", statusMocks.validation, "altertable api /service_accounts -f label=bad --json", 6, "validation_error"],
    ["server error", statusMocks.server, "altertable api /whoami --json", 8, "server_error"],
  ])("%s failure emits JSON error envelope", async (_name, mock, command, exitCode, code) => {
    await workspace.setupMockHttp(mock);
    const result = await workspace.runCommand(command);
    const error = JSON.parse(result.stderr);

    expect(result.exitCode).toBe(exitCode);
    expect(result.stdout).toBe("");
    expect(error).toMatchObject({ error: true, exit_code: exitCode });
    if (code !== undefined) {
      expect(error.code).toBe(code);
    }
  });

  test("missing management credentials exits 10 with configuration_error", async () => {
    const isolated = await createTestWorkspace({ ALTERTABLE_API_KEY: undefined, ALTERTABLE_ENV: undefined });
    try {
      const result = await isolated.runCommand("altertable api /whoami --json");
      expect(result.exitCode).toBe(10);
      expect(JSON.parse(result.stderr)).toMatchObject({ error: true, exit_code: 10, code: "configuration_error" });
    } finally {
      await isolated.cleanup();
    }
  });

  test("missing query credentials identify the lakehouse plane", async () => {
    const isolated = await createTestWorkspace({
      ALTERTABLE_API_KEY: undefined,
      ALTERTABLE_ENV: undefined,
    });
    try {
      const result = await isolated.runCommand(`altertable --json query "SELECT 1"`);
      const error = JSON.parse(result.stderr);

      expect(result.exitCode).toBe(10);
      expect(error).toMatchObject({
        code: "configuration_error",
        message: expect.stringContaining("No lakehouse credentials"),
      });
    } finally {
      await isolated.cleanup();
    }
  });

  test("network errors exit 9 with network_error", async () => {
    const result = await workspace.runCommand("altertable api /whoami --json", {
      env: { ALTERTABLE_MANAGEMENT_API_BASE: "http://127.0.0.1:1", ALTERTABLE_MOCK_HTTP_FILE: undefined },
    });

    expect(result.exitCode).toBe(9);
    expect(JSON.parse(result.stderr)).toMatchObject({ error: true, exit_code: 9, code: "network_error" });
  });

  test("profile show missing uses configuration error semantics", async () => {
    const result = await workspace.runCommand("altertable profile show missing-profile --json");

    expect(result.exitCode).toBe(10);
    expect(JSON.parse(result.stderr)).toMatchObject({ error: true, exit_code: 10, code: "configuration_error" });
  });

  test("--json warnings are JSON lines on stderr and leave stdout parseable", async () => {
    const isolated = await createTestWorkspace({
      ALTERTABLE_LAKEHOUSE_USERNAME: "testuser",
      ALTERTABLE_LAKEHOUSE_PASSWORD: "testpass",
    });
    try {
      await isolated.setupMockHttp([jsonMock("DELETE", "/query/q-1", { cancelled: true })]);
      const result = await isolated.runCommand("altertable query cancel q-1 --session-id s-1 --json");

      expect(result.exitCode).toBe(0);
      expect(JSON.parse(result.stdout)).toEqual({ cancelled: true });
      expect(result.stderr.trimEnd().split("\n").map((line) => JSON.parse(line))).toEqual([
        { warning: true, code: "deprecated", message: expect.stringMatching(/^--session-id is deprecated\. /) },
      ]);

      const human = await isolated.runCommand("altertable query cancel q-1 --session-id s-1 --no-agent");
      expect(human.exitCode).toBe(0);
      expect(human.stderr).toStartWith("[WARN] --session-id is deprecated.");
    } finally {
      await isolated.cleanup();
    }
  });

  test("--json profile configure and logout print results on stdout", async () => {
    const isolated = await createTestWorkspace({
      ALTERTABLE_API_KEY: undefined,
      ALTERTABLE_ENV: undefined,
    });
    try {
      const configured = await isolated.runCommand(
        "altertable profile configure staging --api-key-stdin --env staging --json",
        { stdin: "atm_staging" },
      );
      expect(configured.exitCode).toBe(0);
      for (const line of configured.stderr.trimEnd().split("\n").filter(Boolean)) {
        expect(JSON.parse(line)).toMatchObject({ warning: true });
      }
      expect(JSON.parse(configured.stdout)).toEqual({
        configured: true,
        profile: "staging",
        saved: ["management_api_key"],
        environment: "staging",
      });

      const human = await isolated.runCommand(
        "altertable profile configure staging --api-key-stdin --env staging --no-agent",
        { stdin: "atm_staging" },
      );
      expect(human.stdout.trim()).toBe("Saved management API key for environment staging.");

      const loggedOut = await isolated.runCommand("altertable logout --json");
      expect(loggedOut.exitCode).toBe(0);
      expect(JSON.parse(loggedOut.stdout)).toEqual({
        cleared: true,
        kept_profile: null,
        removed_profiles: expect.arrayContaining(["staging"]),
      });
    } finally {
      await isolated.cleanup();
    }
  });

  test("usage errors exit 1", async () => {
    const result = await workspace.runCommand("altertable --json query");

    expect(result.exitCode).toBe(1);
  });

  test.each(["login", "profile configure"])(
    "%s renders multiline configuration guidance without command examples",
    async (command) => {
      const isolated = await createTestWorkspace({
        ALTERTABLE_API_KEY: undefined,
        ALTERTABLE_ENV: undefined,
      });
      try {
        const result = await isolated.runCommand(`altertable ${command}`);

        expect(result.exitCode).toBe(10);
        expect(result.stdout).toBe("");
        expect(result.stderr).toStartWith("[ERROR] ");
        expect(result.stderr).toContain("altertable profile configure");
        expect(result.stderr).toContain("--api-key-stdin");
        expect(result.stderr).not.toContain("--api-key atm_");
        expect(result.stderr.trimEnd().split("\n").length).toBeGreaterThan(1);
        expect(result.stderr).not.toContain("\\x0a");
        expect(result.stderr).not.toContain("\nEXAMPLES\n");
      } finally {
        await isolated.cleanup();
      }
    },
  );

  test("invalid trailing timeouts use the JSON error envelope", async () => {
    const result = await workspace.runCommand(
      'altertable query "SELECT 1" --connect-timeout nope --json',
    );
    const error = JSON.parse(result.stderr);

    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe("");
    expect(error).toMatchObject({ error: true, exit_code: 1 });
    expect(result.stderr).not.toContain("/Users/");
  });

  test("invalid global profiles render without a stack trace", async () => {
    const isolated = await createTestWorkspace({
      ALTERTABLE_API_KEY: undefined,
      ALTERTABLE_ENV: undefined,
    });
    try {
      const configured = await isolated.runCommand(
        "altertable profile configure default --api-key atm_default --env production",
      );
      expect(configured.exitCode).toBe(0);

      const result = await isolated.runCommand(
        "altertable profile show --profile definitely_missing_profile",
      );

      expect(result.exitCode).toBe(10);
      expect(result.stderr).toContain("Profile not found: definitely_missing_profile");
      expect(result.stderr).not.toContain("cli/src/");
      expect(result.stderr).not.toContain(" at ");
    } finally {
      await isolated.cleanup();
    }
  });

  test.each(["update", "upgrade"])("%s checks an explicit version", async (command) => {
    const result = await workspace.runCommand(`altertable ${command} ${VERSION} --check`);

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain(`Target version v${VERSION} is already installed.`);
  });

  test("update accepts inherited global flags after its arguments", async () => {
    const json = await workspace.runCommand(`altertable update ${VERSION} --check --json`);
    const plain = await workspace.runCommand(`altertable update ${VERSION} --check --no-color`);

    expect(json.exitCode).toBe(0);
    expect(JSON.parse(json.stdout).latest_version).toBe(VERSION);
    expect(plain.exitCode).toBe(0);
    expect(plain.stdout).not.toContain("\u001B[");
  });

  test("removed update flags are rejected", async () => {
    const result = await workspace.runCommand("altertable update --install");

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("Unknown option --install.");
  });
});
