#!/usr/bin/env node
"use strict";

// Downloads the release binary for this platform and checks it against the
// checksums.txt bundled into the npm package at publish time. The bundled copy
// is covered by npm's provenance, so a release asset replaced after publishing
// is refused instead of run.
//
// npm 12 skips install scripts by default, so run.js calls install() on every
// start, and it downloads the binary when it is missing. Every log line goes to
// stderr: under run.js, stdout is the MCP channel.

const { execFileSync } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const https = require("https");
const os = require("os");
const path = require("path");

const VERSION = require("./package.json").version;
const REPO = "GeiserX/Archive-TG-MCP";
const BIN_NAME = process.platform === "win32" ? "telegram-archive-mcp.exe" : "telegram-archive-mcp";
const BIN_DIR = path.join(__dirname, "bin");
const BIN_PATH = path.join(BIN_DIR, BIN_NAME);
const CHECKSUMS_PATH = path.join(__dirname, "checksums.txt");

const MAX_REDIRECTS = 5;
const REQUEST_TIMEOUT_MS = 30_000;
// The archives are about 5 MB; anything far larger is not one of them.
const MAX_DOWNLOAD_BYTES = 64 * 1024 * 1024;
// GitHub serves release assets from github.com, then redirects to its asset host.
const ALLOWED_HOSTS = new Set([
  "github.com",
  "release-assets.githubusercontent.com",
  "objects.githubusercontent.com",
]);

function log(msg) {
  process.stderr.write(`${msg}\n`);
}

function getPlatformArch() {
  const platformMap = { darwin: "darwin", linux: "linux", win32: "windows" };
  const archMap = { x64: "amd64", arm64: "arm64" };
  const p = platformMap[process.platform];
  const a = archMap[process.arch];
  if (!p || !a) {
    throw new Error(`Unsupported platform: ${process.platform}-${process.arch}`);
  }
  return { platform: p, arch: a };
}

function getAssetName() {
  const { platform, arch } = getPlatformArch();
  const ext = platform === "windows" ? "zip" : "tar.gz";
  return `telegram-archive-mcp_${VERSION}_${platform}_${arch}.${ext}`;
}

// describe gives the reason of an error. Node leaves the message empty when it
// tried several addresses, and keeps the reasons in `errors`.
function describe(err) {
  return err.message || (err.errors || []).map((e) => e.message).join("; ") || err.code || String(err);
}

// checkURL refuses anything but https to a GitHub release host, so a redirect
// can neither downgrade to cleartext nor point somewhere else.
function checkURL(raw, base) {
  const u = new URL(raw, base);
  if (u.protocol !== "https:") {
    throw new Error(`Refusing non-https download URL: ${u.protocol}//${u.host}`);
  }
  if (!ALLOWED_HOSTS.has(u.hostname)) {
    throw new Error(`Refusing download from unexpected host: ${u.hostname}`);
  }
  return u;
}

const HEX64 = /^[0-9a-f]{64}$/;

// expectedHash returns the sha256 for assetName from checksums.txt content:
// lines of "<64 hex> <name>", with sha256sum's optional "*" before the name.
// Parsed by position rather than one regex, so no line can make it backtrack.
function expectedHash(checksumsText, assetName) {
  for (const raw of checksumsText.split("\n")) {
    const line = raw.trim();
    const hash = line.slice(0, 64);
    const sep = line.charAt(64);
    if (!HEX64.test(hash) || (sep !== " " && sep !== "\t")) {
      continue;
    }
    let name = line.slice(65).trim();
    if (name.startsWith("*")) {
      name = name.slice(1);
    }
    if (name === assetName) {
      return hash;
    }
  }
  throw new Error(`No checksum for ${assetName} in the bundled checksums.txt`);
}

function readBundledChecksums() {
  try {
    return fs.readFileSync(CHECKSUMS_PATH, "utf-8");
  } catch {
    throw new Error(
      "checksums.txt is not bundled with this package, so the download cannot be verified. Install a published release from npm."
    );
  }
}

// download streams url to dest, following at most MAX_REDIRECTS redirects to
// allowed hosts, and returns the sha256 of what it wrote.
function download(url, dest, redirects = 0) {
  return new Promise((resolve, reject) => {
    let u;
    try {
      u = checkURL(url);
    } catch (err) {
      return reject(err);
    }
    const req = https.get(u, { timeout: REQUEST_TIMEOUT_MS }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        if (redirects >= MAX_REDIRECTS) {
          return reject(new Error(`Too many redirects (>${MAX_REDIRECTS})`));
        }
        let next;
        try {
          next = new URL(res.headers.location, u).toString();
        } catch (err) {
          return reject(err);
        }
        return download(next, dest, redirects + 1).then(resolve, reject);
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`Download failed: HTTP ${res.statusCode}`));
      }
      const hash = crypto.createHash("sha256");
      const out = fs.createWriteStream(dest, { mode: 0o600 });
      let size = 0;
      res.on("data", (chunk) => {
        size += chunk.length;
        if (size > MAX_DOWNLOAD_BYTES) {
          req.destroy(new Error(`Download larger than ${MAX_DOWNLOAD_BYTES} bytes`));
          return;
        }
        hash.update(chunk);
      });
      res.on("error", reject);
      out.on("error", reject);
      out.on("finish", () => resolve(hash.digest("hex")));
      res.pipe(out);
    });
    req.on("timeout", () => req.destroy(new Error(`Request timed out after ${REQUEST_TIMEOUT_MS}ms`)));
    req.on("error", reject);
  });
}

function checkChain(start, allowRootSymlink) {
  const uid = process.getuid();
  let cur = path.dirname(start);
  while (true) {
    const stat = fs.lstatSync(cur);
    const badOwner = stat.uid !== 0 && stat.uid !== uid;
    if (stat.isSymbolicLink()) {
      if (!allowRootSymlink || badOwner) {
        throw new Error(`ancestor ${cur} is an untrusted symlink`);
      }
    } else {
      const writableByOthers = (stat.mode & 0o022) !== 0;
      const sticky = (stat.mode & 0o1000) !== 0;
      if (!stat.isDirectory() || badOwner || (writableByOthers && !sticky)) {
        throw new Error(`ancestor ${cur} can be modified by another user`);
      }
    }
    const parent = path.dirname(cur);
    if (parent === cur) {
      break;
    }
    cur = parent;
  }
}

// checkAncestors ensures no existing ancestor of dir (either lexical or
// resolved) can be modified by another user to swap out our private cache tree.
function checkAncestors(dir) {
  if (!process.getuid) {
    return;
  }
  const abs = path.resolve(dir);
  checkChain(abs, true);
  const real = fs.realpathSync(abs);
  if (real !== abs) {
    checkChain(real, false);
  }
}

// privateDir makes dir for this user only, and refuses one that another user
// owns or can write to: the binary in it is going to be run.
function privateDir(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stat = fs.lstatSync(dir);
  const foreign = process.getuid && (stat.uid !== process.getuid() || (stat.mode & 0o022) !== 0);
  if (!stat.isDirectory() || foreign) {
    throw new Error(`${dir} must be a folder that only you can write to`);
  }
}

// privateBinary verifies that a cached binary is a regular file owned by this
// user and not writable by others before the launcher trusts it.
function privateBinary(file) {
  const stat = fs.lstatSync(file);
  const foreign = process.getuid && (stat.uid !== process.getuid() || (stat.mode & 0o022) !== 0);
  if (!stat.isFile() || foreign) {
    throw new Error(`${file} must be a regular file that only you can write to`);
  }
}

// installDir returns the folder for the binary: the package's own bin/, or a
// cache folder of the user when the package belongs to somebody else, as after
// "npm install -g" by root.
function installDir() {
  try {
    fs.mkdirSync(BIN_DIR, { recursive: true });
    fs.rmdirSync(fs.mkdtempSync(path.join(BIN_DIR, "probe-")));
    return { dir: BIN_DIR, cached: false };
  } catch (err) {
    if (!["EACCES", "EPERM", "EROFS"].includes(err.code)) {
      throw err;
    }
  }
  try {
    const xdg = process.env.XDG_CACHE_HOME;
    const cache = xdg && path.isAbsolute(xdg) ? xdg : path.join(os.homedir(), ".cache");
    const { platform, arch } = getPlatformArch();
    const own = path.join(cache, "archive-tg-mcp");
    const dir = path.join(own, `${VERSION}-${platform}-${arch}`);
    privateDir(own);
    checkAncestors(own);
    privateDir(dir);
    return { dir, cached: true };
  } catch (err) {
    throw new Error(`No folder for the binary: ${BIN_DIR} is not writable, and ${describe(err)}`);
  }
}

// install returns the path of the binary, and downloads it first if needed.
async function install() {
  if (fs.existsSync(BIN_PATH)) {
    return BIN_PATH;
  }
  const { dir, cached } = installDir();
  const target = path.join(dir, BIN_NAME);
  if (fs.existsSync(target)) {
    if (cached) {
      privateBinary(target);
    }
    return target;
  }
  const assetName = getAssetName();
  const want = expectedHash(readBundledChecksums(), assetName);
  const url = `https://github.com/${REPO}/releases/download/v${VERSION}/${assetName}`;

  const work = fs.mkdtempSync(path.join(os.tmpdir(), "telegram-archive-mcp-"));
  try {
    const archive = path.join(work, assetName);
    log(`Downloading telegram-archive-mcp v${VERSION} for ${process.platform}-${process.arch}...`);
    const got = await download(url, archive).catch((err) => {
      throw new Error(`Cannot download ${url}: ${describe(err)}`);
    });
    if (got !== want) {
      throw new Error(`Checksum mismatch for ${assetName}: expected ${want}, got ${got}`);
    }
    log("SHA-256 checksum verified against the bundled checksums.txt.");

    // tar ships with macOS, Linux and Windows 10+, and bsdtar (macOS, Windows)
    // reads zip too. On Windows, name System32's bsdtar: Git Bash puts GNU tar
    // first in PATH, which reads no zip. Arguments go straight to the program,
    // never through a shell; tar's errors go to stderr, never stdout.
    const tar =
      process.platform === "win32"
        ? path.join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe")
        : "tar";
    // The files belong to the user who installs, whatever owner the archive names.
    execFileSync(tar, ["--no-same-owner", "-xf", archive, "-C", work, BIN_NAME], { stdio: ["ignore", "ignore", "inherit"] });
    const extracted = path.join(work, BIN_NAME);
    if (process.platform !== "win32") {
      fs.chmodSync(extracted, 0o755);
    }
    if (cached) {
      // Re-verify the cache chain right before writing in case anything changed during download.
      privateDir(path.dirname(dir));
      checkAncestors(path.dirname(dir));
      privateDir(dir);
    }
    // Move into place in one step, so a concurrent start never sees half a file.
    const staged = `${target}.${process.pid}.tmp`;
    try {
      fs.copyFileSync(extracted, staged);
      fs.renameSync(staged, target);
    } catch (err) {
      // Windows does not replace a program that runs: another start was faster.
      if (!fs.existsSync(target)) {
        throw err;
      }
      if (cached) {
        privateDir(dir);
        privateBinary(target);
      }
    } finally {
      fs.rmSync(staged, { force: true });
    }
    log(`Installed telegram-archive-mcp to ${target}`);
    return target;
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

module.exports = { install, describe, checkURL, expectedHash, getAssetName };

if (require.main === module) {
  install().catch((err) => {
    // Not fatal: npx hides this text and would end without a reason. run.js
    // tries again on first start, and shows why when that fails too.
    log(`telegram-archive-mcp is not installed yet: ${describe(err)}`);
    log("The first start tries again.");
  });
}
