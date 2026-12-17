// Auto-updates for the Debian package built from GitHub. A new release is
// downloaded in the background; it installs (with a password prompt) when Lux
// quits. Does nothing when Lux runs from source, e.g. on the developer's PC.
const { app, Notification } = require('electron');

let updater = null;
let manual = false;

function enabled() { return updater !== null; }

function check(byHand) {
  if (!updater) return;
  manual = !!byHand;
  updater.checkForUpdates().catch(e => console.log('lux: update check failed:', e.message));
}

function notify(body) { new Notification({ title: 'Lux', body }).show(); }

function start() {
  if (!app.isPackaged) return;
  try { ({ autoUpdater: updater } = require('electron-updater')); } catch { return; }
  updater.autoDownload = true;
  updater.autoInstallOnAppQuit = true;
  updater.on('update-downloaded', info =>
    notify(`Lux ${info.version} is ready. It installs the next time you quit Lux.`));
  updater.on('update-not-available', () => { if (manual) notify('Lux is up to date.'); });
  updater.on('error', e => { console.log('lux: updater:', e.message); if (manual) notify('Could not check for updates.'); });
  check(false);
  setInterval(() => check(false), 6 * 60 * 60 * 1000);
}

module.exports = { start, check, enabled };
