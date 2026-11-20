const { execFile } = require("node:child_process");
const { existsSync } = require("node:fs");
const path = require("node:path");
const { promisify } = require("node:util");

const execFileAsync = promisify(execFile);
const setupError = "Could not install Chromium. Check your internet connection and try again.";
let installation;

async function ensureBrowser(log) {
  const { chromium } = require("playwright");
  const executable = chromium.executablePath();
  const marker = path.resolve(path.dirname(executable), "..", "INSTALLATION_COMPLETE");
  const complete = () => existsSync(marker) && existsSync(executable);
  if (complete()) return;

  log?.("Setting up Chromium for Google Forms. This can take a few minutes...");
  if (!installation) {
    const cli = path.join(path.dirname(require.resolve("playwright/package.json")), "cli.js");
    const args = [cli, "install", "chromium", "--no-shell"];
    if (existsSync(marker)) args.push("--force");

    installation = execFileAsync(process.execPath, args, {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
      windowsHide: true
    }).then(() => {
      if (!complete()) throw new Error("Playwright did not install the expected Chromium executable.");
    }).catch((cause) => {
      throw new Error(setupError, { cause });
    }).finally(() => {
      installation = undefined;
    });
  }

  await installation;
}

module.exports = { ensureBrowser };
