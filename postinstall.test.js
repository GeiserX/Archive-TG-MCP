"use strict";

const test = require("node:test");
const assert = require("node:assert");
const { execFileSync, spawnSync } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { checkURL, expectedHash, getAssetName } = require("./postinstall.js");
const { version } = require("./package.json");

const windows = process.platform === "win32";

const PLATFORMS = ["darwin_amd64.tar.gz", "darwin_arm64.tar.gz", "linux_amd64.tar.gz", "linux_arm64.tar.gz", "windows_amd64.zip", "windows_arm64.zip"];
const sumsOf = (platforms, v = version) =>
  platforms.map((p) => `${"0".repeat(64)}  telegram-archive-mcp_${v}_${p}\n`).join("");

function temp(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "archive-tg-npm-")));
  t.after(() => {
    fs.chmodSync(dir, 0o755);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

function copy(dir, ...files) {
  for (const file of files) {
    fs.copyFileSync(path.join(__dirname, file), path.join(dir, file));
  }
}

const SUMS = [
  "70cc8115c8c917d6957b09a2ae6b2d344d14645881f2c5470cb09a05bcf84bac  telegram-archive-mcp_0.3.1_darwin_amd64.tar.gz",
  "9f0ea782f10c85468644b6b8adef4602fb712905583dea08d9fd5c54ad55625c  telegram-archive-mcp_0.3.1_windows_amd64.zip",
  "",
].join("\n");

test("checkURL accepts https GitHub release hosts", () => {
  for (const u of [
    "https://github.com/GeiserX/Archive-TG-MCP/releases/download/v1/x.tar.gz",
    "https://release-assets.githubusercontent.com/github-production-release-asset/1/2",
    "https://objects.githubusercontent.com/github-production-release-asset-2e65be/1",
  ]) {
    assert.strictEqual(checkURL(u).toString(), u);
  }
});

test("checkURL refuses a downgrade to http", () => {
  assert.throws(() => checkURL("http://github.com/GeiserX/x"), /non-https/);
  assert.throws(() => checkURL("http://release-assets.githubusercontent.com/x"), /non-https/);
});

test("checkURL refuses any other host", () => {
  assert.throws(() => checkURL("https://evil.example/x.tar.gz"), /unexpected host/);
  assert.throws(() => checkURL("https://github.com.evil.example/x"), /unexpected host/);
});

test("expectedHash finds the asset's line", () => {
  assert.strictEqual(
    expectedHash(SUMS, "telegram-archive-mcp_0.3.1_windows_amd64.zip"),
    "9f0ea782f10c85468644b6b8adef4602fb712905583dea08d9fd5c54ad55625c"
  );
});

test("expectedHash refuses an asset with no line, and a suffix match", () => {
  assert.throws(() => expectedHash(SUMS, "telegram-archive-mcp_0.3.1_linux_arm64.tar.gz"), /No checksum/);
  assert.throws(() => expectedHash(SUMS, "amd64.zip"), /No checksum/);
});

test("expectedHash reads sha256sum's binary marker and CRLF line ends", () => {
  const sums = [
    "70cc8115c8c917d6957b09a2ae6b2d344d14645881f2c5470cb09a05bcf84bac *telegram-archive-mcp_0.3.1_darwin_arm64.tar.gz",
    "9f0ea782f10c85468644b6b8adef4602fb712905583dea08d9fd5c54ad55625c  telegram-archive-mcp_0.3.1_linux_amd64.tar.gz",
  ].join("\r\n");
  assert.strictEqual(
    expectedHash(sums, "telegram-archive-mcp_0.3.1_darwin_arm64.tar.gz"),
    "70cc8115c8c917d6957b09a2ae6b2d344d14645881f2c5470cb09a05bcf84bac"
  );
  assert.strictEqual(
    expectedHash(sums, "telegram-archive-mcp_0.3.1_linux_amd64.tar.gz"),
    "9f0ea782f10c85468644b6b8adef4602fb712905583dea08d9fd5c54ad55625c"
  );
});

test("getAssetName names this version's archive", () => {
  const version = require("./package.json").version;
  const names = [];
  for (const os of ["darwin", "linux", "windows"]) {
    for (const arch of ["amd64", "arm64"]) {
      names.push(`telegram-archive-mcp_${version}_${os}_${arch}.${os === "windows" ? "zip" : "tar.gz"}`);
    }
  }
  assert.ok(names.includes(getAssetName()), `${getAssetName()} is not one of ${names.join(", ")}`);
});

// A release archive made by the release script, and a preload that serves it in
// place of GitHub. `tar` is logged and then run.
function release(t) {
  const root = temp(t);
  const build = path.join(root, "build");
  fs.mkdirSync(build);
  copy(build, "Cargo.toml", "LICENSE", "README.md");
  fs.writeFileSync(path.join(build, "telegram-archive-mcp"), '#!/bin/sh\necho "$0"\n');
  const [, platform, arch] = getAssetName().match(/_([a-z]+)_([a-z0-9]+)\.tar\.gz$/);
  execFileSync(path.join(__dirname, ".github/scripts/pack.sh"), [platform, arch, "telegram-archive-mcp"], { cwd: build, stdio: "pipe" });
  const archive = path.join(build, "dist", getAssetName());

  const pkg = path.join(root, "pkg");
  fs.mkdirSync(pkg);
  copy(pkg, "package.json", "postinstall.js", "run.js");
  const hash = crypto.createHash("sha256").update(fs.readFileSync(archive)).digest("hex");
  fs.writeFileSync(path.join(pkg, "checksums.txt"), `${hash}  ${getAssetName()}\n`);

  const preload = path.join(root, "preload.js");
  fs.writeFileSync(preload, `
    const childProcess = require("child_process");
    const fs = require("fs");
    const { execFileSync } = childProcess;
    childProcess.execFileSync = (file, args, options) => {
      fs.writeFileSync(${JSON.stringify(path.join(root, "tar.json"))}, JSON.stringify(args));
      return execFileSync(file, args, options);
    };
    require("https").get = (url, options, callback) => {
      const answer = fs.createReadStream(${JSON.stringify(archive)});
      callback(Object.assign(answer, { statusCode: 200, headers: {} }));
      return { on() {}, destroy() {} };
    };
  `);
  const cache = path.join(root, "cache");
  const start = (file, more = "", env = { XDG_CACHE_HOME: cache }) => {
    fs.writeFileSync(path.join(root, "more.js"), more);
    const args = ["-r", preload, "-r", path.join(root, "more.js"), path.join(pkg, file)];
    return spawnSync(process.execPath, args, { encoding: "utf8", env: { ...process.env, ...env } });
  };
  return { root, archive, pkg, cache, start };
}

const posix = { skip: windows && "needs a POSIX shell" };

test("release archives name root as the owner of every file", posix, (t) => {
  const { archive } = release(t);
  const tar = require("node:zlib").gunzipSync(fs.readFileSync(archive));
  const names = [];
  for (let at = 0; tar[at] !== 0; ) {
    const field = (from, length) => tar.toString("latin1", at + from, at + from + length).replace(/[\0 ]+$/, "");
    // bsdtar adds a header with extra times before each file.
    if (!field(0, 100).startsWith("PaxHeader/")) names.push(field(0, 100));
    assert.equal(parseInt(field(108, 8), 8), 0, "uid");
    assert.equal(parseInt(field(116, 8), 8), 0, "gid");
    at += 512 + Math.ceil(parseInt(field(124, 12), 8) / 512) * 512;
  }
  assert.deepEqual(names, ["telegram-archive-mcp", "LICENSE", "README.md"]);
});

test("the installer unpacks for the user who installs", posix, (t) => {
  const { root, pkg, start } = release(t);
  const result = start("postinstall.js");
  assert.equal(result.status, 0, result.stderr);
  assert.ok(JSON.parse(fs.readFileSync(path.join(root, "tar.json"))).includes("--no-same-owner"));
  const binary = path.join(pkg, "bin", "telegram-archive-mcp");
  const stat = fs.statSync(binary);
  assert.equal(stat.uid, process.getuid());
  assert.equal(stat.mode & 0o777, 0o755);
  assert.equal(start("run.js").stdout, `${binary}\n`);
});

test("a start that loses the race runs the binary of the other one", posix, (t) => {
  const { pkg, start } = release(t);
  const bin = path.join(pkg, "bin");
  const rename = (other) => `
    const fs = require("fs");
    fs.renameSync = (from, to) => {
      ${other}
      throw Object.assign(new Error("EPERM: operation not permitted, rename"), { code: "EPERM" });
    };`;
  const alone = start("run.js", rename(""));
  assert.equal(alone.status, 1);
  assert.match(alone.stderr, /EPERM/);
  assert.deepEqual(fs.readdirSync(bin), [], "no temporary file stays");
  const lost = start("run.js", rename("fs.copyFileSync(from, to);"));
  assert.equal(lost.stdout, `${path.join(bin, "telegram-archive-mcp")}\n`, lost.stderr);
  assert.deepEqual(fs.readdirSync(bin), ["telegram-archive-mcp"]);
});

const user = { skip: windows ? "needs POSIX permissions" : process.getuid() === 0 && "root can write anywhere" };

const cacheKey = (() => {
  const [, platform, arch] = getAssetName().match(/_([a-z]+)_([a-z0-9]+)\.(?:tar\.gz|zip)$/);
  return `${version}-${platform}-${arch}`;
})();

test("a package folder of somebody else sends the binary to the user's cache", user, (t) => {
  const { pkg, cache, start } = release(t);
  const own = path.join(cache, "archive-tg-mcp");
  const binary = path.join(own, cacheKey, "telegram-archive-mcp");
  // Without bin/, and with one that is not writable.
  for (const withBin of [false, true]) {
    if (withBin) fs.mkdirSync(path.join(pkg, "bin"), { mode: 0o555 });
    fs.chmodSync(pkg, 0o555);
    const first = start("run.js");
    fs.chmodSync(pkg, 0o755);
    assert.equal(first.stdout, `${binary}\n`, first.stderr);
    assert.match(first.stderr, /checksum verified/);
    for (const dir of [own, path.dirname(binary)]) {
      assert.equal(fs.statSync(dir).mode & 0o777, 0o700, dir);
    }
    fs.chmodSync(pkg, 0o555);
    const second = start("run.js");
    fs.chmodSync(pkg, 0o755);
    assert.equal(second.stdout, `${binary}\n`);
    assert.equal(second.stderr, "", "it is downloaded once");
    fs.rmSync(cache, { recursive: true });
  }
});

test("a user without a home folder gets the whole reason", user, (t) => {
  const { pkg, start } = release(t);
  fs.chmodSync(pkg, 0o555);
  const result = start("run.js", 'require("os").homedir = () => { throw new Error("no home"); };', { XDG_CACHE_HOME: "" });
  fs.chmodSync(pkg, 0o755);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /No folder for the binary: .* is not writable, and no home/);
});

test("a cache that others can write to is refused", user, (t) => {
  const { pkg, cache, start } = release(t);
  const own = path.join(cache, "archive-tg-mcp");
  fs.mkdirSync(path.join(own, cacheKey), { recursive: true });
  fs.writeFileSync(path.join(own, cacheKey, "telegram-archive-mcp"), "#!/bin/sh\necho planted\n", { mode: 0o755 });
  fs.chmodSync(own, 0o777);
  fs.chmodSync(pkg, 0o555);
  const result = start("run.js");
  fs.chmodSync(pkg, 0o755);
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /only you can write to/);
});

test("a cache under a non-sticky world-writable ancestor is refused", user, (t) => {
  const { pkg, cache, start } = release(t);
  fs.mkdirSync(cache, { recursive: true });
  fs.chmodSync(cache, 0o777);
  const own = path.join(cache, "archive-tg-mcp");
  fs.mkdirSync(path.join(own, cacheKey), { recursive: true, mode: 0o700 });
  fs.chmodSync(own, 0o700);
  fs.chmodSync(path.join(own, cacheKey), 0o700);
  fs.chmodSync(pkg, 0o555);
  const result = start("run.js");
  fs.chmodSync(pkg, 0o755);
  fs.chmodSync(cache, 0o755);
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /can be modified by another user/);
});

test("a failed download does not fail the install, and the first start says why", (t) => {
  const root = temp(t);
  copy(root, "package.json", "postinstall.js", "run.js");
  fs.writeFileSync(path.join(root, "checksums.txt"), sumsOf(PLATFORMS));
  // Node reports several failed addresses as an error without a message.
  fs.writeFileSync(path.join(root, "preload.js"), `
    require("https").get = () => ({
      on(event, reject) {
        if (event === "error") reject(new AggregateError([new Error("connect ECONNREFUSED 127.0.0.1:443")]));
      },
    });
  `);
  const start = (file) => spawnSync(process.execPath, ["-r", path.join(root, "preload.js"), path.join(root, file)], { encoding: "utf8" });
  for (const [file, status] of [["postinstall.js", 0], ["run.js", 1]]) {
    const result = start(file);
    assert.equal(result.status, status, result.stderr);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /Cannot download https:\/\/github\.com\/.*: connect ECONNREFUSED 127\.0\.0\.1:443/);
  }
});

test("nothing is packed without the checksums of all six archives", (t) => {
  const root = temp(t);
  copy(root, "package.json", "postinstall.js", "prepack.js");
  const pack = (sums) => {
    if (sums !== undefined) fs.writeFileSync(path.join(root, "checksums.txt"), sums);
    return spawnSync(process.execPath, [path.join(root, "prepack.js")], { encoding: "utf8" });
  };
  assert.match(pack().stderr, /Not packed: .*checksums\.txt/);
  for (const missing of PLATFORMS) {
    const result = pack(sumsOf(PLATFORMS.filter((p) => p !== missing)));
    assert.equal(result.status, 1, missing);
    assert.ok(result.stderr.includes(missing), result.stderr);
  }
  assert.equal(pack(sumsOf(PLATFORMS, "0.0.1")).status, 1);
  const complete = pack(sumsOf(PLATFORMS));
  assert.deepEqual([complete.status, complete.stdout, complete.stderr], [0, "", ""]);
  assert.equal(require("./package.json").scripts.prepack, "node prepack.js");
});
