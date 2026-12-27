#!/usr/bin/env node
"use strict";

const { spawn } = require("child_process");
const os = require("os");
const { install, describe } = require("./postinstall.js");

function fail(err) {
  process.stderr.write(`archive-tg-mcp: ${describe(err)}\n`);
  process.exit(1);
}

// Register signal handlers before spawning so a signal arriving right after
// startup or during install never terminates the wrapper without forwarding
// it to the server (and so the child does not inherit SIG_IGN).
let child = null;
let stopped = false;
for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) {
  process.on(signal, () => {
    if (child) {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill(signal);
      }
    } else {
      stopped = true;
      process.exit(128 + os.constants.signals[signal]);
    }
  });
}

// npm 12, pnpm and Bun skip install scripts by default, so the binary may not
// be there yet: install() fetches and verifies it. It logs to stderr only.
install().then((binary) => {
  if (stopped) return;
  const env = { ...process.env, TRANSPORT: "stdio" };
  child = spawn(binary, process.argv.slice(2), { env, stdio: "inherit" });
  child.on("error", fail);
  child.on("exit", (code, signal) => process.exit(signal ? 128 + os.constants.signals[signal] : code));
}).catch(fail);
