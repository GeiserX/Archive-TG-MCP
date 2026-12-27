"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");

const windows = process.platform === "win32";

/** A copy of the installed package. `binary` puts a stand-in in its bin folder. */
function stage(t, binary) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "archive-tg-run-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const file of ["package.json", "postinstall.js", "run.js"]) {
    fs.copyFileSync(path.join(__dirname, file), path.join(root, file));
  }
  fs.mkdirSync(path.join(root, "bin"));
  binary(path.join(root, "bin", `telegram-archive-mcp${windows ? ".exe" : ""}`));
  return path.join(root, "run.js");
}

test("the command passes arguments, stdio and the exit code on", t => {
  // Node itself stands in for the binary, so this runs on Windows too.
  const run = stage(t, file =>
    windows ? fs.copyFileSync(process.execPath, file) : fs.symlinkSync(process.execPath, file));
  const code = "process.stdin.on('data', d => { process.stdout.write(process.env.TRANSPORT + d); process.exitCode = 7; })";
  const result = spawnSync(process.execPath, [run, "-e", code], { input: " hello", encoding: "utf8" });
  assert.equal(result.stdout, "stdio hello");
  assert.equal(result.stderr, "");
  assert.equal(result.status, 7);
});

// Windows has no signals to pass on.
const skip = windows && "needs POSIX signals";
for (const [signal, number] of [["SIGTERM", 15], ["SIGINT", 2], ["SIGHUP", 1]]) {
  const signalled = async (t, script) => {
    const run = stage(t, file => fs.writeFileSync(file, `#!/bin/sh\n${script}\n`, { mode: 0o755 }));
    const child = spawn(process.execPath, [run], { stdio: ["ignore", "pipe", "inherit"] });
    let pid;
    let out = "";
    child.stdout.on("data", chunk => {
      if (pid) return;
      out += chunk;
      const nl = out.indexOf("\n");
      if (nl === -1) return;
      pid = Number(out.slice(0, nl));
      child.kill(signal);
    });
    const ended = await new Promise(resolve => child.on("exit", (...ended) => resolve(ended)));
    // The server is gone too, not left behind.
    assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
    return ended;
  };
  test(`${signal} reaches the server, which picks the exit code`, { skip }, async t => {
    const script = `trap 'exit 7' ${signal.slice(3)}; echo $$; n=0; while [ $n -lt 100 ]; do sleep 0.1; n=$((n+1)); done`;
    assert.deepEqual(await signalled(t, script), [7, null]);
  });
  test(`a server that ${signal} kills gives 128 + ${number}`, { skip }, async t => {
    assert.deepEqual(await signalled(t, "echo $$; exec sleep 10"), [128 + number, null]);
  });
}
