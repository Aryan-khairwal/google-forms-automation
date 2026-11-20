const assert = require("node:assert/strict");
const childProcess = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { chromium } = require("playwright");

test("desktop browser setup shares downloads, retries failures, and reuses the installed revision", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "autoform-browser-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));

  const executable = path.join(directory, "chrome-linux64", "chrome");
  const marker = path.join(directory, "INSTALLATION_COMPLETE");
  fs.mkdirSync(path.dirname(executable));
  t.mock.method(chromium, "executablePath", () => executable);

  const launches = [];
  const originalExecFile = childProcess.execFile;
  t.after(() => { childProcess.execFile = originalExecFile; });
  childProcess.execFile = (file, args, options, callback) => {
    launches.push({ file, args, options, callback });
  };
  const { ensureBrowser } = require("../desktop/browserSetup.cjs");

  const firstAttempts = Promise.allSettled([ensureBrowser(), ensureBrowser()]);
  assert.equal(launches.length, 1);
  assert.equal(launches[0].file, process.execPath);
  assert.equal(launches[0].options.env.ELECTRON_RUN_AS_NODE, "1");
  assert.deepEqual(launches[0].args.slice(1), ["install", "chromium", "--no-shell"]);
  launches[0].callback(new Error("Offline"));
  for (const result of await firstAttempts) {
    assert.equal(result.status, "rejected");
    assert.match(result.reason.message, /Check your internet connection/);
  }

  const retry = ensureBrowser();
  assert.equal(launches.length, 2);
  fs.writeFileSync(executable, "");
  fs.writeFileSync(marker, "");
  launches[1].callback(null);
  await retry;
  await ensureBrowser();
  assert.equal(launches.length, 2);

  fs.rmSync(executable);
  const repair = ensureBrowser();
  assert.equal(launches.length, 3);
  assert.equal(launches[2].args.at(-1), "--force");
  launches[2].callback(null);
  await assert.rejects(repair, (error) => error.cause?.message === "Playwright did not install the expected Chromium executable.");
});
