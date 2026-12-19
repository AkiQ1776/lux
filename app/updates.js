// Auto-updates for the Debian package built from GitHub. A new release is
// downloaded in the background; it installs (with a password prompt) when Lux
// quits. Does nothing when Lux runs from source, e.g. on the developer's PC.
const { app, Notification } = require('electron');

let updater = null;
let manual = false;
let onReady = () => {};

function enabled() { return updater !== null; }

function check(byHand) {
  if (!updater) return;
  manual = !!byHand;
  updater.checkForUpdates().catch(e => console.log('lux: update check failed:', e.message));
}

function notify(body) { new Notification({ title: 'Lux', body }).show(); }

function ready(version) {
  notify(`Lux ${version} is ready. Press the green arrow at the top of Lux: Lux closes completely (leaving any call), installs it and opens again. Or it installs the next time you quit.`);
  onReady(version);
}

// Restart now and install the downloaded update.
function restart() {
  if (process.env.LUX_UPDATE_DEMO) { app.relaunch(); app.exit(0); return; }
  if (updater) updater.quitAndInstall(false, true);
  else { app.relaunch(); app.exit(0); }   // no installer (run from source): still a full restart
}

function start(cb) {
  if (cb) onReady = cb;
  // LUX_UPDATE_DEMO=<version>: show the "update ready" notice and button without downloading anything.
  if (process.env.LUX_UPDATE_DEMO) {
    setTimeout(() => ready(process.env.LUX_UPDATE_DEMO), 8000);
    return;
  }
  if (!app.isPackaged) return;
  try { ({ autoUpdater: updater } = require('electron-updater')); } catch { return; }
  updater.autoDownload = true;
  updater.autoInstallOnAppQuit = true;
  updater.on('update-downloaded', info => ready(info.version));
  updater.on('update-not-available', () => { if (manual) notify('Lux is up to date.'); });
  updater.on('error', e => { console.log('lux: updater:', e.message); if (manual) notify('Could not check for updates.'); });
  check(false);
  // Every 10 minutes, so a new release shows its green arrow on every PC (Linux and
  // Windows alike) soon after it is published.
  setInterval(() => check(false), 10 * 60 * 1000);
}

module.exports = { start, check, enabled, restart };
