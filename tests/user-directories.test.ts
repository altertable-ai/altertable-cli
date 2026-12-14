import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { chmod, lstat, mkdir, mkdtemp, readdir, rename, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const cliPath =
  process.env.ALTERTABLE_TEST_CLI_PATH ??
  join(dirname(fileURLToPath(import.meta.url)), "../cli/src/cli.ts");
const homeVariable = process.platform === "win32" ? "USERPROFILE" : "HOME";
let root: string;
let project: string;
let home: string;
let environment: Record<string, string>;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "altertable-user-directories-"));
  project = join(root, "project");
  home = join(root, "home");
  await mkdir(project);
  await mkdir(home);
  environment = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (value !== undefined && !name.startsWith("ALTERTABLE_") && !name.startsWith("XDG_")) {
      environment[name] = value;
    }
  }
  Object.assign(environment, {
    HOME: home,
    USERPROFILE: home,
    ALTERTABLE_SECRET_BACKEND: "file",
    ALTERTABLE_AGENT_MODE: "0",
    ALTERTABLE_NO_UPDATE_CHECK: "1",
    NO_COLOR: "1",
    BUN_RUNTIME_TRANSPILER_CACHE_PATH: join(root, "bun-cache"),
  });
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function run(arguments_: string[], cwd = project, input?: Blob) {
  const child = Bun.spawn([process.execPath, cliPath, ...arguments_], {
    cwd,
    env: environment,
    stdin: input ?? "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { stdout, stderr, exitCode };
}

async function configure() {
  const inputPath = join(root, "credential-input.txt");
  await Bun.write(inputPath, "atm_directory_test\n");
  return run(
    ["profile", "configure", "--api-key-stdin", "--env", "production", "--json"],
    project,
    Bun.file(inputPath),
  );
}

for (const { name, arguments_, secret } of [
  {
    name: "management API key",
    arguments_: ["--api-key-stdin", "--env", "production"],
    secret: "atm_pipe_test",
  },
  {
    name: "lakehouse password",
    arguments_: ["--user", "brightfold_prod", "--password-stdin"],
    secret: "password_pipe_test",
  },
]) {
  test(`piped ${name} input completes credential storage before exiting`, async () => {
    const saved = await run(
      ["profile", "configure", ...arguments_, "--json"],
      project,
      new Blob([`${secret}\n`]),
    );
    expect(saved.exitCode).toBe(0);
    const path = join(home, ".config", "altertable", "credentials");
    expect(await Bun.file(path).text()).toContain(secret);
    expect((await run(["profile", "show", "--json"], root)).exitCode).toBe(0);
    expect(saved.stdout).not.toContain(secret);
  });
}

for (const source of [homeVariable, "XDG_CONFIG_HOME", "ALTERTABLE_CONFIG_HOME"] as const) {
  test(`credentials and profiles stay accessible across working directories using ${source}`, async () => {
    const configHome = join(root, "settings");
    let configDir = join(home, ".config", "altertable");
    if (source === homeVariable) {
      environment.XDG_CONFIG_HOME = "";
      environment.ALTERTABLE_CONFIG_HOME = "";
    }
    if (source === "XDG_CONFIG_HOME") {
      environment.XDG_CONFIG_HOME = configHome;
      environment.HOME = "ignored-relative-home";
      configDir = join(configHome, "altertable");
    }
    if (source === "ALTERTABLE_CONFIG_HOME") {
      environment.ALTERTABLE_CONFIG_HOME = configHome;
      environment.XDG_CONFIG_HOME = "ignored-relative-path";
      environment.HOME = "ignored-relative-home";
      configDir = configHome;
    }
    const saved = await configure();
    expect(saved.exitCode).toBe(0);
    expect(await Bun.file(join(configDir, "credentials")).text()).toContain("atm_directory_test");
    const shown = await run(["profile", "show", "--json"], root);
    expect(shown.exitCode).toBe(0);
    expect(JSON.parse(shown.stdout).profile.auth.management).toBe("api_key");
    expect(JSON.parse(shown.stdout).profile.config_file).toBe(
      join(configDir, "profiles", "default", "config"),
    );
    expect(shown.stdout).not.toContain("atm_directory_test");
    expect(await readdir(project)).toEqual([]);
  });
}

for (const source of [homeVariable, "XDG_CONFIG_HOME", "ALTERTABLE_CONFIG_HOME"] as const) {
  test(`refuses relative ${source} before writing config or credentials`, async () => {
    environment[source] = "relative-settings";
    const result = await configure();
    expect(result.exitCode).toBe(10);
    expect(result.stdout).toBe("");
    expect(JSON.parse(result.stderr).message).toContain(
      source === homeVariable ? "home directory" : source,
    );
    expect(result.stderr).toContain("absolute");
    expect(await readdir(project)).toEqual([]);
    expect(await readdir(home)).toEqual([]);
  });
}

for (const [shell, source] of [
  ["fish", "XDG_CONFIG_HOME"],
  ["bash", "XDG_DATA_HOME"],
  ["zsh", homeVariable],
] as const) {
  test(`completion install refuses relative ${source} without writing shell files`, async () => {
    environment.ALTERTABLE_CONFIG_HOME = join(root, "settings");
    environment[source] = "relative-settings";
    const result = await run(["completion", "install", shell, "--json"]);
    expect(result.exitCode).toBe(10);
    expect(result.stderr).toContain(source === homeVariable ? "home directory" : source);
    expect(await readdir(project)).toEqual([]);
    expect(await readdir(home)).toEqual([]);
  });
}

test("completion and profile storage share the XDG config root", async () => {
  environment.XDG_CONFIG_HOME = join(root, "xdg");
  expect((await configure()).exitCode).toBe(0);
  const completion = await run(["completion", "install", "fish", "--json"]);
  expect(completion.exitCode).toBe(0);
  const path = join(root, "xdg", "fish", "completions", "altertable.fish");
  expect(JSON.parse(completion.stdout).completionPath).toBe(path);
  expect(await Bun.file(path).text()).toContain("complete");
  expect(existsSync(join(project, ".config"))).toBe(false);
});

test("fish installation writes completion without changing shell startup files", async () => {
  const result = await run(["completion", "install", "fish"]);
  expect(result.exitCode).toBe(0);
  const path = join(home, ".config", "fish", "completions", "altertable.fish");
  expect(await Bun.file(path).text()).toContain("altertable fish completion");
  expect(result.stdout).toContain("Shell completion installed");
  expect(result.stdout).toContain(path);
  expect(result.stdout).toContain("Startup: automatic");
  expect(result.stdout).toContain("Docs:    Shell completion");
  expect(existsSync(join(home, ".bashrc"))).toBe(false);
  expect(existsSync(join(home, ".zshrc"))).toBe(false);
});

test("zsh installation updates its startup file idempotently", async () => {
  for (let invocation = 0; invocation < 2; invocation += 1) {
    expect((await run(["completion", "install", "zsh"])).exitCode).toBe(0);
  }
  const path = join(home, ".local", "share", "zsh", "site-functions", "_altertable");
  expect(await Bun.file(path).text()).toContain("#compdef altertable");
  const startup = await Bun.file(join(home, ".zshrc")).text();
  expect(startup).toContain("autoload -Uz compinit");
  expect(startup.match(/>>> altertable completion/g)).toHaveLength(1);
});

test("bash installation can leave its startup file unchanged", async () => {
  const result = await run(["completion", "install", "bash", "--no-rc"]);
  expect(result.exitCode).toBe(0);
  const path = join(home, ".local", "share", "bash-completion", "completions", "altertable");
  expect(await Bun.file(path).text()).toContain("altertable");
  expect(existsSync(join(home, ".bashrc"))).toBe(false);
  expect(result.stdout).toContain("Startup: left unchanged (--no-rc)");
});

if (process.platform === "win32") {
  for (const { name, value } of [
    { name: "unset", value: undefined },
    { name: "empty", value: "" },
    { name: "a different directory", value: "other-home" },
  ]) {
    test(`Windows uses USERPROFILE when HOME is ${name}`, async () => {
      if (value === undefined) delete environment.HOME;
      else environment.HOME = value === "other-home" ? join(root, value) : value;
      const saved = await configure();
      expect(saved.exitCode).toBe(0);
      expect(saved.stderr).toContain("Windows ACLs are not validated");
      expect(saved.stderr).not.toContain("chmod 600");
      expect(await Bun.file(join(home, ".config", "altertable", "credentials")).text()).toContain(
        "atm_directory_test",
      );
      expect((await run(["profile", "show", "--json"], root)).exitCode).toBe(0);
      expect(existsSync(join(root, "other-home", ".config"))).toBe(false);
      expect(await readdir(project)).toEqual([]);
    });
  }

  for (const path of ["C:settings", "\\settings", "/settings"]) {
    test(`refuses drive-dependent config path ${path}`, async () => {
      environment.ALTERTABLE_CONFIG_HOME = path;
      expect((await configure()).exitCode).toBe(10);
      expect(await readdir(project)).toEqual([]);
    });
  }
}

async function fakeUpgrade(generate: string) {
  const bin = join(root, "bin");
  await mkdir(bin);
  environment.PATH = root;
  environment.ALTERTABLE_UPDATE_INSTALLER = "npm";
  environment.ALTERTABLE_UPDATE_INSTALL_METHOD = "package-manager";
  environment.XDG_CONFIG_HOME = join(root, "config");
  environment.XDG_DATA_HOME = join(root, "data");
  const npm = join(root, "npm");
  // Source verifies npm’s global bin. The installed JS bundle verifies via PATH.
  const cli = join(cliPath.endsWith(".ts") ? bin : root, "altertable");
  await Bun.write(npm, `#!/bin/sh
if [ "$1" = prefix ]; then echo "$PATH"; fi
`);
  await Bun.write(cli, `#!/bin/sh
case "$*" in
  --version) echo 999.0.0 ;;
  "completion generate "*) ${generate} ;;
  *) exit 1 ;;
esac
`);
  await chmod(npm, 0o755);
  await chmod(cli, 0o755);
}

async function installScript(shell: string): Promise<string> {
  const install = await run(["completion", "install", shell, "--no-rc", "--json"]);
  expect(install.exitCode).toBe(0);
  return JSON.parse(install.stdout).completionPath;
}

test.skipIf(process.platform === "win32")("update refreshes installed completions using the verified global CLI", async () => {
  await fakeUpgrade('/bin/cat "$3.new"');
  const replacements = new Map<string, string>();
  for (const shell of ["bash", "fish", "zsh"]) {
    const path = await installScript(shell);
    const original = await Bun.file(path).text();
    const upgraded = original.replaceAll("query", "new-query");
    expect(upgraded).not.toBe(original);
    await Bun.write(join(project, shell + ".new"), upgraded);
    replacements.set(path, upgraded);
  }
  const update = await run(["update", "999.0.0", "--json"]);
  expect(update.exitCode, update.stderr + update.stdout).toBe(0);
  expect(update.stderr).toBe("");
  expect(JSON.parse(update.stdout).verified_version).toBe("999.0.0");
  for (const [path, upgraded] of replacements) {
    expect(await Bun.file(path).text()).toBe(upgraded);
  }
  expect(existsSync(join(home, ".bashrc"))).toBe(false);
  expect(existsSync(join(home, ".zshrc"))).toBe(false);
});

test.skipIf(process.platform === "win32")("upgrade skips edited, symlinked and missing completions", async () => {
  await fakeUpgrade('echo "$3" >> generated');
  const fish = await installScript("fish");
  const edited = (await Bun.file(fish).text()) + "# custom\n";
  await Bun.write(fish, edited);
  const bash = await installScript("bash");
  const linked = join(root, "linked");
  await rename(bash, linked);
  await symlink(linked, bash);

  expect((await run(["upgrade", "999.0.0"])).exitCode).toBe(0);
  expect(await Bun.file(fish).text()).toBe(edited);
  expect((await lstat(bash)).isSymbolicLink()).toBe(true);
  expect(existsSync(join(root, "data", "zsh"))).toBe(false);
  expect(existsSync(join(project, "generated"))).toBe(false);
});

test.skipIf(process.platform === "win32")("failed generation and concurrent edits leave scripts intact", async () => {
  await fakeUpgrade(`case "$3" in
    bash) echo partial; exit 1 ;;
    fish) echo "# edited" > "$XDG_CONFIG_HOME/fish/completions/altertable.fish"; /bin/cat fish.new ;;
    zsh) /bin/cat zsh.new ;;
  esac`);
  const bash = await installScript("bash");
  const original = await Bun.file(bash).text();
  const fish = await installScript("fish");
  await Bun.write(join(project, "fish.new"), (await Bun.file(fish).text()) + "# upgraded\n");
  const zsh = await installScript("zsh");
  const upgraded = (await Bun.file(zsh).text()) + "# upgraded\n";
  await Bun.write(join(project, "zsh.new"), upgraded);
  expect((await run(["update", "999.0.0"])).exitCode).toBe(0);
  expect(await Bun.file(bash).text()).toBe(original);
  expect(await Bun.file(fish).text()).toBe("# edited\n");
  expect(await Bun.file(zsh).text()).toBe(upgraded);
});

test.skipIf(process.platform === "win32")("update ignores usage text from a successful generator", async () => {
  await fakeUpgrade('echo "Usage: altertable completion"');
  const fish = await installScript("fish");
  const original = await Bun.file(fish).text();
  expect((await run(["update", "999.0.0"])).exitCode).toBe(0);
  expect(await Bun.file(fish).text()).toBe(original);
});
