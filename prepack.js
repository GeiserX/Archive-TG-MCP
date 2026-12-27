"use strict";

// npm runs this before it packs or publishes. Without the checksums of the six
// archives of this version, the package could not install its binary, and a
// version number on npm cannot be used twice.

const fs = require("fs");
const path = require("path");
const { version } = require("./package.json");
const { expectedHash } = require("./postinstall.js");

try {
  const sums = fs.readFileSync(path.join(__dirname, "checksums.txt"), "utf8");
  for (const os of ["darwin", "linux", "windows"]) {
    for (const arch of ["amd64", "arm64"]) {
      expectedHash(sums, `telegram-archive-mcp_${version}_${os}_${arch}.${os === "windows" ? "zip" : "tar.gz"}`);
    }
  }
} catch (err) {
  console.error(`Not packed: ${err.message}`);
  console.error(`Download checksums.txt of release v${version} into this folder first.`);
  process.exit(1);
}
