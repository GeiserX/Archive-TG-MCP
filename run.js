#!/usr/bin/env node
"use strict";

const { spawn } = require("child_process");
const os = require("os");
const { install, describe } = require("./postinstall.js");

function fail(err) {
  process.stderr.write(`archive-tg-mcp: ${describe(err)}\n`);
  process.exit(1);
}

// npm 12, pnpm and Bun skip install scripts by default, so the binary may not
// be there yet: install() fetches and verifies it. It logs to stderr only.
install().then((binary) => {
  const env = { ...process.env, TRANSPORT: "stdio" };
  const child = spawn(binary, process.argv.slice(2), { env, stdio: "inherit" });
  child.on("error", fail);
  // A client stops this process. The server has to hear of it.
  for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) {
    process.on(signal, () => child.kill(signal));
  }
  child.on("exit", (code, signal) => process.exit(signal ? 128 + os.constants.signals[signal] : code));
}).catch(fail);
