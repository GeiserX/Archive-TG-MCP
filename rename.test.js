"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync, spawnSync } = require("node:child_process");
const pkg = require("./package.json");
const server = require("./server.json");
const legacy = require("./deprecated/telegram-archive-mcp/package.json");

test("the registry, npm and image label identify the same server", () => {
  assert.equal(pkg.name, "archive-tg-mcp");
  assert.equal(server.name, "io.github.GeiserX/archive-tg-mcp");
  assert.equal(pkg.mcpName, server.name);
  const npm = server.packages.find(p => p.registryType === "npm");
  assert.equal(npm.identifier, pkg.name);
  const dockerfile = fs.readFileSync(path.join(__dirname, "Dockerfile"), "utf8");
  assert.ok(dockerfile.includes(`LABEL io.modelcontextprotocol.server.name="${server.name}"`));
});

test("every file that carries the version names the same version", () => {
  const cargo = file => fs.readFileSync(path.join(__dirname, file), "utf8")
    .match(/^name = "archive-tg-mcp"\r?\nversion = "(.+)"/m)[1];
  assert.equal(cargo("Cargo.toml"), pkg.version);
  assert.equal(cargo("Cargo.lock"), pkg.version);
  assert.equal(server.version, pkg.version);
  const [npm, oci] = ["npm", "oci"].map(type => server.packages.find(p => p.registryType === type));
  assert.equal(npm.version, pkg.version);
  assert.equal(oci.identifier, `drumsergio/telegram-archive-mcp:v${pkg.version}`);
  assert.equal(legacy.version, pkg.version);
  assert.equal(legacy.dependencies[pkg.name], `^${pkg.version}`);
});

// The stand-in binary is a shell script, which Windows cannot run.
const skip = process.platform === "win32" && "needs a POSIX shell";
test("the old package's npm page explains the move", { skip }, () => {
  const dir = path.join(__dirname, "deprecated", legacy.name);
  const raw = JSON.parse(execFileSync("npm", ["pack", "--dry-run", "--json", "--offline"], { cwd: dir, encoding: "utf8" }));
  const pack = Array.isArray(raw) ? raw[0] : raw[legacy.name] || Object.values(raw)[0];
  assert.deepEqual(pack.files.map(f => f.path).sort(), ["LICENSE", "README.md", "package.json", "run.js"]);
  assert.equal(fs.readFileSync(path.join(dir, "LICENSE"), "utf8"), fs.readFileSync(path.join(__dirname, "LICENSE"), "utf8"));
  assert.equal(legacy.homepage, pkg.homepage);
  assert.equal(legacy.repository.url, pkg.repository.url);
  assert.ok(legacy.keywords.length > 0);
});

test("both npm commands and the old package forward arguments over stdio", { skip }, t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "archive-tg-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const source = path.join(root, "release");
  fs.mkdirSync(source);
  assert.equal(legacy.name, "telegram-archive-mcp");
  fs.writeFileSync(path.join(source, "package.json"), JSON.stringify(pkg));
  for (const file of pkg.files) {
    if (file !== "checksums.txt") fs.copyFileSync(path.join(__dirname, file), path.join(source, file));
  }

  function npm(...args) {
    return execFileSync("npm", [...args, "--offline", "--ignore-scripts", "--silent"],
      { cwd: root, encoding: "utf8" }).trim();
  }
  const release = npm("pack", source);
  const shim = npm("pack", path.join(__dirname, "deprecated", legacy.name));
  const warning = "telegram-archive-mcp is deprecated. Use archive-tg-mcp instead.\n";

  // npm may pick either package for the old command when both are installed.
  for (const packages of [[release], [release, shim]]) {
    const prefix = path.join(root, packages.length === 1 ? "current" : "both");
    npm("install", "--prefix", prefix, "--no-audit", "--no-fund", ...packages.map(p => path.join(root, p)));
    const modules = path.join(prefix, "node_modules");
    const bin = path.join(modules, pkg.name, "bin");
    fs.mkdirSync(bin);
    // Stand in for the downloaded release binary. Never fetch an asset in this test.
    fs.writeFileSync(path.join(bin, "telegram-archive-mcp"),
      '#!/bin/sh\necho "$TRANSPORT $1"\nexit 7\n', { mode: 0o755 });

    function probe(command, stderr) {
      const result = spawnSync(command, ["--version"], { encoding: "utf8" });
      assert.ifError(result.error);
      assert.equal(result.status, 7, result.stderr);
      assert.equal(result.stdout, "stdio --version\n");
      assert.equal(result.stderr, stderr);
    }
    probe(path.join(modules, ".bin", pkg.name), "");
    probe(path.join(modules, ".bin", legacy.name), warning);
    if (packages.includes(shim)) {
      probe(path.join(modules, legacy.name, legacy.bin[legacy.name]), warning);
    }
  }
});
