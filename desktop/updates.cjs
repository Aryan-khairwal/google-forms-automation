const fs = require("node:fs");
const path = require("node:path");
const { app, dialog, Menu } = require("electron");

function setupUpdates(window, isFormInUse) {
  if (!app.isPackaged || !fs.existsSync(path.join(process.resourcesPath, "app-update.yml"))) return;

  const { autoUpdater } = require("electron-updater");
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;

  let downloadedVersion;
  let checking = false;
  const inform = (message, detail) => dialog.showMessageBox(window, { type: "info", message, detail });
  const finishReviewFirst = "Finish your form run and close its review window, then choose Check for Updates again.";

  async function offerRestart() {
    if (window.isDestroyed()) return;
    if (isFormInUse()) {
      await inform("AutoForm update ready", finishReviewFirst);
      return;
    }

    const { response } = await dialog.showMessageBox(window, {
      type: "info",
      message: `AutoForm ${downloadedVersion} is ready to install`,
      detail: "Restart AutoForm to apply the update. On Linux, installation can ask for your administrator password.",
      buttons: ["Restart and Update", "Later"],
      defaultId: 1,
      cancelId: 1,
      noLink: true
    });
    if (response !== 0 || window.isDestroyed()) return;
    if (isFormInUse()) {
      await inform("AutoForm update ready", finishReviewFirst);
      return;
    }
    autoUpdater.quitAndInstall();
  }

  async function checkForUpdates() {
    if (checking || window.isDestroyed()) return;
    checking = true;
    let failureAction = "check for updates";
    try {
      if (!downloadedVersion) {
        const result = await autoUpdater.checkForUpdates();
        if (window.isDestroyed()) return;
        if (!result) throw new Error("The updater is unavailable.");
        if (!result.isUpdateAvailable) {
          await inform("AutoForm is up to date", `You’re using AutoForm ${app.getVersion()}.`);
          return;
        }

        const { version } = result.updateInfo;
        const { response } = await dialog.showMessageBox(window, {
          type: "info",
          message: `AutoForm ${version} is available`,
          detail: `You’re using AutoForm ${app.getVersion()}.`,
          buttons: ["Download Update", "Later"],
          defaultId: 1,
          cancelId: 1,
          noLink: true
        });
        if (response !== 0 || window.isDestroyed()) return;

        failureAction = "download the update";
        window.setProgressBar(2);
        try {
          await autoUpdater.downloadUpdate(result.cancellationToken);
          downloadedVersion = version;
        } finally {
          if (!window.isDestroyed()) window.setProgressBar(-1);
        }
      }

      failureAction = "install the update";
      await offerRestart();
    } catch {
      if (!window.isDestroyed()) {
        const detail = failureAction === "install the update"
          ? "Choose Check for Updates again to retry."
          : "Check your connection to GitHub Releases and try again.";
        await inform(`Could not ${failureAction}`, detail);
      }
    } finally {
      checking = false;
    }
  }

  autoUpdater.on("error", (error) => console.error("AutoForm updater:", error.message));
  autoUpdater.on("download-progress", ({ percent }) => {
    if (!window.isDestroyed()) window.setProgressBar(percent / 100);
  });

  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { role: "fileMenu" },
    { role: "editMenu" },
    { role: "viewMenu" },
    { role: "windowMenu" },
    {
      role: "help",
      submenu: [{ label: "Check for Updates…", click: () => checkForUpdates().catch(console.error) }]
    }
  ]));
}

module.exports = { setupUpdates };
