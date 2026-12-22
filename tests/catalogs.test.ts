import { beforeAll, describe, expect, test } from "bun:test";
import { createTestWorkspace, type TestWorkspace } from "./helpers.ts";
import { catalogsMock, jsonMock } from "./mock-http.ts";

describe("altertable catalog", () => {
  let workspace: TestWorkspace;

  beforeAll(async () => {
    workspace = await createTestWorkspace({
      ALTERTABLE_API_KEY: "atm_test",
      ALTERTABLE_ENV: "production",
      ALTERTABLE_MANAGEMENT_API_BASE: undefined,
    });
  });

  test("create posts to databases with the expected payload and confirmation", async () => {
    await workspace.setupHttpLog();
    await workspace.setupMockHttp(catalogsMock());

    const result = await workspace.runCommand('altertable catalog create "Warehouse"');

    expect(result.exitCode).toBe(0);
    expect(await workspace.httpLogValue("METHOD")).toBe("POST");
    expect(await workspace.httpLogValue("URL")).toBe("https://app.altertable.ai/rest/v1/environments/production/databases");
    expect(await workspace.httpLogValue("AUTH")).toBe("Authorization: [REDACTED]");
    expect(await workspace.readHttpLog()).not.toContain("atm_test");
    expect(await workspace.httpLogJsonValue("PAYLOAD")).toEqual({ engine: "altertable", name: "Warehouse" });
    expect(result.stdout).toContain('Created catalog "Warehouse"');
  });

  test("create requires a configured management plane", async () => {
    const result = await workspace.runCommand("altertable catalog create X", {
      env: { ALTERTABLE_ENV: "" },
    });
    expect(result.exitCode).toBe(10);
    expect(result.stderr).toContain(
      "Creating a catalog requires the management API, but the management plane is not configured. Set ALTERTABLE_API_KEY and ALTERTABLE_ENV.",
    );
  });

  test("create rejects flag-shaped and extra input before sending a request", async () => {
    await workspace.setupHttpLog();
    await workspace.setupMockHttp(catalogsMock());

    const result = await workspace.runCommand(
      "altertable catalog create --engine altertable --name Analytics",
    );

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("Unknown option --engine");
    expect(await workspace.readHttpLog()).not.toContain("METHOD=");
  });

  test("list requests databases and connections and renders databases first", async () => {
    await workspace.setupHttpLog();
    await workspace.setupMockHttp(catalogsMock());

    const result = await workspace.runCommand("altertable catalog");
    const urls = await workspace.httpLogValues("URL");

    expect(result.exitCode).toBe(0);
    // The requests run at the same time, so their order in the log varies.
    expect(urls.toSorted()).toEqual([
      "https://app.altertable.ai/rest/v1/environments/production/connections",
      "https://app.altertable.ai/rest/v1/environments/production/databases",
    ]);
    expect(result.stdout).toMatch(/SLUG\s+NAME\s+ENGINE\s+CATALOG\s+TYPE/);
    expect(result.stdout.indexOf("warehouse")).toBeLessThan(result.stdout.indexOf("app-replica"));
  });

  test("catalogs remains a callable hidden alias", async () => {
    await workspace.setupMockHttp(catalogsMock());
    const result = await workspace.runCommand("altertable catalogs");
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("warehouse");
  });

  test("catalogs create remains a callable hidden alias", async () => {
    await workspace.setupMockHttp(catalogsMock());
    const result = await workspace.runCommand("altertable catalogs create Analytics");
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain('Created catalog "Warehouse"');
  });

  test("--agent returns a structured catalogs envelope", async () => {
    await workspace.setupMockHttp(catalogsMock());
    const result = await workspace.runCommand("altertable catalog --agent");

    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout).catalogs).toHaveLength(2);
  });

  test("databases always render as altertable engine while connections preserve theirs", async () => {
    await workspace.setupMockHttp(catalogsMock({ databaseEngine: "postgres", includeCreate: false }));

    const result = await workspace.runCommand("altertable catalog");

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toMatch(/^warehouse\s+.*altertable/m);
    expect(result.stdout).toMatch(/^app-replica\s+.*postgres/m);
  });

  test("list hard-fails when a management request fails", async () => {
    await workspace.setupMockHttp([
      jsonMock("GET", "/environments/production/databases", { error: { code: "not_found" } }, 404),
      jsonMock("GET", "/environments/production/connections", { connections: [] }),
    ]);

    const result = await workspace.runCommand("altertable catalog");

    expect(result.exitCode).toBe(4);
  });
});
