// Lux: a lightweight Fluxer wrapper.
// Loads the live Fluxer web client in its own persistent, sandboxed session.
// Tray icon with unread badge, native notifications, close-to-tray, voice/video
// and screen share. Downloads land in a quarantine folder and never auto-open.
const { app, BrowserWindow, Tray, Menu, nativeImage, shell, session,
        desktopCapturer, Notification, ipcMain, dialog, net, clipboard } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const opfill = require('./opfill');
const shareaudio = require('./shareaudio');
const themes = require('./themes');
const plugins = require('./plugins');
const updates = require('./updates');
const holidays = require('./holidays');
const diag = require('./diag');
const deps = require('./deps');

// Open straight into the app (DMs), skipping the marketing landing page.
const URL = 'https://fluxer.com/channels/@me';
const HOSTS = ['fluxer.app', 'fluxer.com', 'fluxer.media', 'fluxerstatic.com',
               'fluxerusercontent.com', 'hcaptcha.com', 'challenges.cloudflare.com'];
const BASE_ICON = path.join(__dirname, 'icon.png');
let ICON = BASE_ICON;   // follows the top theme's colours, see refreshIcon()
const BADGES = path.join(os.homedir(), '.cache', 'lux', 'badges');
const QUARANTINE = path.join(os.homedir(), 'Downloads', 'Lux Quarantine');
// LUX_HOME / LUX_CONFIG / LUX_NAME let a second copy (e.g. a preview build) run
// side by side with its own login and settings.
const HOME_DIR = process.env.LUX_HOME || (process.platform === 'win32'
  ? path.join(process.env.LOCALAPPDATA || os.homedir(), 'Lux') : path.join(os.homedir(), '.local', 'share', 'lux'));
const NAME = process.env.LUX_NAME || 'Lux';
const THEME_DIR = themes.CONFIG_DIR;
const QUICK_CSS = path.join(THEME_DIR, 'quickCss.css');
const ALLOWED_PERMISSIONS = new Set(['notifications', 'media', 'display-capture',
  'clipboard-sanitized-write', 'clipboard-read', 'fullscreen', 'speaker-selection']);

app.setName(NAME);
app.setPath('userData', path.join(HOME_DIR, 'profile'));
// Hardware video decoding (VA-API), so watching streams doesn't max out the CPU.
const WIN = process.platform === 'win32';
if (!WIN) app.commandLine.appendSwitch('enable-features', ['WebRTCPipeWireCapturer', 'AcceleratedVideoDecodeLinuxGL',
  'AcceleratedVideoDecodeLinuxZeroCopyGL', 'AcceleratedVideoEncoder', 'VaapiVideoDecoder', 'VaapiVideoEncoder',
  'VaapiOnNvidiaGPUs', 'VaapiIgnoreDriverChecks'].join(','));
app.commandLine.appendSwitch('ignore-gpu-blocklist');
// Calls must play sound without a click first: otherwise Fluxer shows "Enable audio" and
// you hear nobody until you press it (Chromium's autoplay rule, meant for websites).
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
// Chromium's auto gain keeps turning the system mic volume down during calls (a quiet headset
// mic ends up too quiet to be heard). Fluxer's own gain still works; it just can't move the
// system slider any more.
// Also off: Chromium extras a chat app never uses (cast discovery, translate, page hints, the
// back-forward cache that keeps old pages alive in memory) — less memory and background work.
app.commandLine.appendSwitch('disable-features', ['WebRtcAllowInputVolumeAdjustment', 'MediaRouter', 'DialMediaRouteProvider',
  'Translate', 'OptimizationHints', 'BackForwardCache', 'InterestFeedContentSuggestions'].join(','));
if (!WIN) {
  app.commandLine.appendSwitch('ozone-platform-hint', 'auto');
  app.commandLine.appendSwitch('enable-wayland-ime');
}
if (WIN) app.setAppUserModelId('io.github.akiq1776.lux');   // notifications and taskbar grouping
// Look like plain Chrome so the site treats it as a supported browser.
app.userAgentFallback = app.userAgentFallback.replace(/ (Electron|lux)\/\S+/gi, '');

let win, tray, unread = 0, quitting = false;

function hostOk(uri) {
  try {
    const u = new globalThis.URL(uri);
    if (['about:', 'blob:', 'data:'].includes(u.protocol)) return true;
    return u.protocol === 'https:' && HOSTS.some(h => u.hostname === h || u.hostname.endsWith('.' + h));
  } catch { return false; }
}

function openExternal(uri) {
  console.log('lux: external ->', uri);
  if (/^(https?|mailto):/i.test(uri)) shell.openExternal(uri);
}

function unreadFromTitle(title) {
  const m = /\((\d+)\)/.exec(title || '');
  if (m) return Number(m[1]);
  return /^\s*[•●*]/.test(title || '') ? -1 : 0;
}

// Icons are drawn with <canvas> inside the page and saved as PNGs, so Lux
// needs no ImageMagick. Returns false until the page is up.
const DRAW = async function (spec) {
  const c = document.createElement('canvas');
  c.width = c.height = spec.size;
  const g = c.getContext('2d');
  if (spec.base) {
    const img = new Image();
    img.src = spec.base;
    await img.decode();
    g.drawImage(img, 0, 0, spec.size, spec.size);
  } else {
    g.scale(spec.size / 1024, spec.size / 1024);
    const grad = g.createRadialGradient(512, 512, 0, 512, 512, 480);
    grad.addColorStop(0, spec.colors[0]);
    grad.addColorStop(1, spec.colors[1]);
    g.fillStyle = grad;
    g.beginPath(); g.arc(512, 512, 480, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#fff';
    g.fill(new Path2D('M 512,170 C 545,420 604,479 854,512 C 604,545 545,604 512,854 C 479,604 420,545 170,512 C 420,479 479,420 512,170 Z'));
    g.fillStyle = 'rgba(255,255,255,.67)';
    g.fill(new Path2D('M 760,230 C 768,275 779,286 824,294 C 779,302 768,313 760,358 C 752,313 741,302 696,294 C 741,286 752,275 760,230 Z'));
  }
  if (spec.badge !== undefined) {
    const s = spec.size / 64;
    g.fillStyle = '#e5484d';
    g.beginPath(); g.arc(44 * s, 20 * s, 19 * s, 0, Math.PI * 2); g.fill();
    if (spec.badge) {
      g.fillStyle = '#fff';
      g.font = `bold ${({ 1: 26, 2: 21 }[spec.badge.length] || 15) * s}px sans-serif`;
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(spec.badge, 44 * s, 21 * s);
    }
  }
  return c.toDataURL('image/png');
}.toString();

async function drawPng(out, spec) {
  if (!win) return false;
  const url = await win.webContents.executeJavaScript(`(${DRAW})(${JSON.stringify(spec)})`)
    .catch(e => { console.log('lux: icon draw failed:', e.message); return null; });
  if (typeof url !== 'string' || !url.startsWith('data:image/png;base64,')) return false;
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, Buffer.from(url.slice(22), 'base64'));
  return true;
}

// Tray icon with a red count bubble (-1 = plain dot), drawn once per count.
async function badgeIcon(n) {
  if (n === 0) return ICON;
  const out = path.join(BADGES, `${path.basename(ICON, '.png')}-${n}.png`);
  if (fs.existsSync(out)) return out;
  const base = 'data:image/png;base64,' + fs.readFileSync(ICON).toString('base64');
  const badge = n < 0 ? '' : (n > 99 ? '99+' : String(n));
  return (await drawPng(out, { size: 64, base, badge })) ? out : ICON;
}

async function fillLogin() {
  try {
    const filled = await opfill.fill(win.webContents);
    if (!filled) new Notification({ title: 'Lux', body: 'No login field on this page', icon: ICON }).show();
  } catch (e) {
    console.log('lux: 1Password fill failed:', e.message);
    new Notification({ title: '1Password fill failed', body: e.message, icon: ICON }).show();
  }
}

// Styles: the enabled themes (in the order they were switched on), then Quick CSS
// (~/.config/lux/quickCss.css) on top. Applied on every page load and again
// whenever a theme is toggled or a file in the config folder is saved.
let cssKeys = [], cssQueue = Promise.resolve();
// Runs one update at a time, so overlapping saves and page loads can't leave
// an old copy of the CSS behind.
// The app icon in the theme's colours: the Lux sparkle on that theme's gradient.
// Copied into ~/.local/share/icons so the app menu and taskbar use it too.
async function themedIcon(colors) {
  if (!colors) return BASE_ICON;
  const out = path.join(os.homedir(), '.cache', 'lux', 'icons', `icon-${colors.join('-').replace(/#/g, '')}.png`);
  if (fs.existsSync(out)) return out;
  return (await drawPng(out, { size: 512, colors })) ? out : BASE_ICON;
}

async function refreshIcon() {
  const next = await themedIcon(themes.iconColors());
  if (next === ICON) return;
  ICON = next;
  if (win) win.setIcon(nativeImage.createFromPath(ICON));
  if (tray) tray.setImage(nativeImage.createFromPath(await badgeIcon(unread)));
  // A second copy (LUX_HOME set, e.g. a test build) must not replace the main install's launcher icon.
  if (process.env.LUX_HOME || WIN) return;
  const hicolor = path.join(os.homedir(), '.local', 'share', 'icons', 'hicolor');
  try {
    // Every size the launcher may ask for, so none falls back to a stale or blank icon.
    const img = nativeImage.createFromPath(ICON);
    for (const s of [512, 256, 128, 64, 48, 32]) {
      const dest = path.join(hicolor, `${s}x${s}`, 'apps', 'lux.png');
      if (ICON === BASE_ICON) { fs.rmSync(dest, { force: true }); continue; }
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, s === 512 ? fs.readFileSync(ICON) : img.resize({ width: s, height: s, quality: 'best' }).toPNG());
    }
    const now = new Date();
    fs.utimesSync(hicolor, now, now);   // tells the desktop the icon theme changed
  } catch (e) { console.log('lux: icon copy failed:', e.message); }
}

function applyStyles() {
  refreshIcon().catch(e => console.log('lux: icon failed:', e.message));
  cssQueue = cssQueue.then(async () => {
    if (!win) return;
    const wc = win.webContents;
    const sheets = themes.stylesheets();
    try { sheets.push(fs.readFileSync(QUICK_CSS, 'utf8')); } catch {}
    try {
      for (const key of cssKeys.splice(0)) await wc.removeInsertedCSS(key).catch(() => {});
      for (const css of sheets) if (css.trim()) cssKeys.push(await wc.insertCSS(css));
      wc.executeJavaScript('window.luxDecorRefresh && window.luxDecorRefresh()').catch(() => {});
    } catch (e) { console.log('lux: styles failed:', e.message); }
  });
  return cssQueue;
}

function watchStyles() {
  fs.mkdirSync(themes.USER_DIR, { recursive: true });
  if (!fs.existsSync(QUICK_CSS)) {
    fs.writeFileSync(QUICK_CSS, '/* Lux Quick CSS: applied live to Fluxer on every save. */\n');
  }
  let pending = null;
  const later = () => { clearTimeout(pending); pending = setTimeout(applyStyles, 150); };
  // Watch the folders, so editors that save by replacing the file are still seen.
  fs.watch(THEME_DIR, (ev, name) => { if (name === 'quickCss.css') later(); });
  fs.watch(themes.USER_DIR, (ev, name) => { if (name && name.endsWith('.css')) later(); });
}

// Requests from the "Lux Themes" settings tab.
async function themeAction(action, arg) {
  switch (action) {
    case 'list': return { ...themes.list(), holidayMode: holidays.mode() };
    case 'holiday-mode': holidays.setMode(String(arg)); seasonCheck(); return { ...themes.list(), holidayMode: holidays.mode() };
    case 'toggle': themes.setEnabled(String(arg.id), !!arg.on); await applyStyles(); return themes.list();
    case 'wallpaper': {
      const r = await dialog.showOpenDialog(win, { title: 'Choose a wallpaper',
        properties: ['openFile'], filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }] });
      if (r.canceled || !r.filePaths[0]) return themes.list();
      themes.setWallpaper(r.filePaths[0]); await applyStyles(); return themes.list();
    }
    // Saved only: the page already shows the new value live while the slider moves.
    case 'opacity': themes.setOpacity(arg); return themes.list();
    case 'no-wallpaper': themes.setWallpaper(''); await applyStyles(); return themes.list();
    case 'decor': return { id: themes.decorTheme(), info: holidays.decorInfo(), state: themes.decorState() };
    case 'decor-save': return themes.saveDecor(arg);
    case 'titlebar': themes.setHideTitleBar(!!arg); return themes.list();
    case 'restart': await rememberCall(); quitting = true; diag.stop(); app.relaunch(); app.exit(0); return null;
    case 'folder': shell.openPath(themes.USER_DIR); return null;
    case 'quickcss': shell.openPath(QUICK_CSS); return null;
    default: return null;
  }
}

// Holiday seasons: checked when the page loads and every hour after.
function seasonCheck() {
  if (!win) return;
  const ask = holidays.check(() => applyStyles());
  if (ask) win.webContents.send('lux-holiday', ask);
}
// The page asks once it is ready, so the question isn't lost on a slow load.
function seasonCheckPending() { return holidays.check(() => applyStyles()); }
setInterval(seasonCheck, 3600000);

function show() {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function setupSession(ses) {
  ses.setPermissionRequestHandler((wc, perm, cb) => {
    const ok = ALLOWED_PERMISSIONS.has(perm);
    if (!ok) console.log('lux: denied permission', perm);
    cb(ok);
  });
  ses.setPermissionCheckHandler((wc, perm) => ALLOWED_PERMISSIONS.has(perm));
  // Screen share: on Wayland the portal shows KDE's own screen/window picker.
  ses.setDisplayMediaRequestHandler(async (req, cb) => {
    try {
      const sources = await desktopCapturer.getSources({ types: ['screen', 'window'] });
      if (!sources.length) return cb({});
      if (WIN) {
        // Windows has no system picker: offer the screens and open windows in a dialog.
        // System audio comes along when the share asks for it.
        const list = sources.filter(s => s.name && !/^lux$/i.test(s.name)).slice(0, 12);
        const r = await dialog.showMessageBox(win, { type: 'question', title: 'Lux', message: 'What do you want to share?',
          buttons: [...list.map(s => (s.id.startsWith('screen') ? '🖥️ ' : '🪟 ') + s.name.slice(0, 60)), 'Cancel'],
          cancelId: list.length, noLink: true });
        if (r.response >= list.length) return cb({});
        return cb(req.audioRequested ? { video: list[r.response], audio: 'loopback' } : { video: list[r.response] });
      }
      // No system loopback: it would include Lux's own call audio. preload.js adds
      // the "Lux Share Audio" mic from shareaudio.js instead.
      cb({ video: sources[0] });
    } catch (e) {
      console.log('lux: screen share failed', e);
      cb({});
    }
  }, { useSystemPicker: true });
  // Silent typing: drop the "I'm typing" ping Fluxer sends while you write.
  ses.webRequest.onBeforeRequest({ urls: ['*://*/*/typing'] }, (details, cb) => {
    const block = plugins.get().silentTyping && details.method === 'POST'
      && /\/channels\/\d+\/typing$/.test(new globalThis.URL(details.url).pathname);
    cb({ cancel: block });
  });
  ses.on('will-download', (e, item) => {
    fs.mkdirSync(QUARANTINE, { recursive: true });
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
    const dest = path.join(QUARANTINE, `${stamp}-${path.basename(item.getFilename()) || 'download'}`);
    item.setSavePath(dest);
    item.once('done', (ev, state) => {
      if (state !== 'completed') return;
      try { fs.chmodSync(dest, 0o600); } catch {}
      new Notification({ title: 'Download quarantined', body: path.basename(dest), icon: ICON }).show();
    });
  });
}

function createWindow() {
  const ses = session.fromPartition('persist:fluxer');
  setupSession(ses);
  win = new BrowserWindow({
    width: 1280, height: 820, title: NAME, icon: ICON, autoHideMenuBar: true,
    backgroundColor: '#1e1f22',
    // "Hide title bar": no KDE title bar; Lux draws a slim one inside the page.
    frame: !themes.hideTitleBar(),
    webPreferences: { session: ses, sandbox: true, contextIsolation: true,
                      preload: path.join(__dirname, 'preload.js'),
                      nodeIntegration: false, spellcheck: true },
  });
  win.setMenuBarVisibility(false);
  // A network blip (Wi-Fi/VPN change) while loading would leave a blank error page; retry instead.
  let retries = 0;
  win.webContents.on('did-fail-load', (e, code, desc, url, isMain) => {
    if (!isMain || code === -3) return; // -3 = aborted by a normal navigation
    const wait = Math.min(30, 2 ** retries++) * 1000;
    console.log(`lux: load failed (${desc}), retrying in ${wait / 1000}s`);
    setTimeout(() => { if (!win.isDestroyed()) win.loadURL(url && url.startsWith('https://') ? url : URL); }, wait);
  });
  win.webContents.on('did-finish-load', () => { retries = 0; });
  win.loadURL(URL);

  const wc = win.webContents;
  wc.setWindowOpenHandler(({ url }) => {
    if (hostOk(url) && url !== 'about:blank') {
      return { action: 'allow', overrideBrowserWindowOptions: { parent: win, width: 560, height: 720,
               autoHideMenuBar: true, webPreferences: { sandbox: true, contextIsolation: true } } };
    }
    if (url !== 'about:blank') openExternal(url);
    return { action: 'deny' };
  });
  wc.on('dom-ready', applyStyles);
  // The church-year symbols (decor.js) run in the page like Fluxer's own scripts.
  const DECOR_JS = fs.readFileSync(path.join(__dirname, 'decor.js'), 'utf8');
  wc.on('dom-ready', () => wc.executeJavaScript(DECOR_JS).catch(e => console.log('lux: decor failed:', e.message)));
  // Personal tweaks file (git-ignored, never in builds): runs only where it exists.
  let PERSONAL_JS = ''; try { PERSONAL_JS = fs.readFileSync(path.join(__dirname, 'personal.js'), 'utf8'); } catch {}
  if (PERSONAL_JS) wc.on('dom-ready', () => wc.executeJavaScript(PERSONAL_JS).catch(() => {}));
  // Self-repair: when Fluxer fails to start ("Failed to bootstrap app", usually stale cached
  // files after a Fluxer update), Lux clears only the cached files and service worker and
  // reloads, instead of you having to reset app data. Sign-in and settings stay.
  // Step 2, if that wasn't enough: also clear Fluxer's offline database (it re-downloads).
  let repairs = 0, repairBusy = false;
  const repair = async why => {
    if (repairBusy || repairs >= 2) return;
    repairBusy = true; repairs++;
    console.log(`lux: page failed to start (${why}), repair step ${repairs}`);
    diag.note('self-repair', `step ${repairs}: ${why}`);
    try {
      await ses.clearCache();
      await ses.clearStorageData({ storages: repairs === 1 ? ['serviceworkers', 'cachestorage', 'shadercache']
                                                           : ['serviceworkers', 'cachestorage', 'shadercache', 'indexdb'] });
    } catch (e) { console.log('lux: repair failed:', e.message); }
    await rememberCall();
    setTimeout(() => { repairBusy = false; if (!win.isDestroyed()) wc.reloadIgnoringCache(); }, 500);
  };
  // A healthy start resets the counter (after a minute without problems).
  wc.on('did-finish-load', () => setTimeout(() => { if (!repairBusy) repairs = 0; }, 60000));
  wc.on('console-message', e => {
    if (e.level === 'error' && /Failed to bootstrap app/.test(e.message)) repair(e.message.replace(/^.*Failed to bootstrap app:\s*/, '').slice(0, 100));
    // Errors from Lux's own injected code (no web address) count as Lux bugs and are auto-reported.
    if (e.level === 'error' && !/^https?:/.test(e.sourceId || '')) { diag.note('lux page error', e.message); return; }
    if (e.level === 'error' || e.level === 'warning') {
      console.log(`lux: page ${e.level}: ${e.message}`);
      if (e.level === 'error' || !/preload/i.test(e.message)) diag.note('page ' + e.level, e.message);
    }
  });
  wc.on('will-navigate', (e, url) => {
    if (!hostOk(url)) { e.preventDefault(); openExternal(url); }
  });
  // Passkeys can't reach Electron on Linux; send the passkey page back to the
  // normal login, then fill it from 1Password once per visit.
  let autofilled = false;
  wc.on('did-navigate-in-page', (e, url) => onPage(url));
  wc.on('did-navigate', (e, url) => onPage(url));
  function onPage(url) {
    const p = new globalThis.URL(url).pathname;
    if (p.startsWith('/passkey-bridge')) { wc.loadURL('https://fluxer.com/login'); return; }
    if (p.startsWith('/login')) {
      if (!autofilled) { autofilled = true; setTimeout(fillLogin, 1500); }
    } else autofilled = false;
  }
  wc.on('page-title-updated', (e, title) => {
    const n = unreadFromTitle(title);
    if (n !== unread) {
      unread = n;
      badgeIcon(n).then(p => { if (unread === n) tray.setImage(nativeImage.createFromPath(p)); });
      // Windows: a small unread dot on the taskbar button too.
      if (WIN && win) win.setOverlayIcon(n === 0 ? null : nativeImage.createFromDataURL('data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><circle cx="8" cy="8" r="7" fill="#e74c3c"/></svg>')), n > 0 ? `${n} unread` : n < 0 ? 'unread' : '');
      tray.setToolTip(n === 0 ? NAME : n < 0 ? `${NAME}: unread` : `${NAME}: ${n} unread`);
    }
  });
  wc.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    const k = input.key.toLowerCase();
    if (input.control && input.shift && k === 'l') { e.preventDefault(); fillLogin(); }
    else if (input.control && k === 'q') { e.preventDefault(); quitting = true; app.quit(); }
    else if (k === 'f5' || (input.control && k === 'r')) { e.preventDefault(); rememberCall().then(() => wc.reload()); }
    else if (input.control && (k === '+' || k === '=')) { e.preventDefault(); wc.setZoomLevel(wc.getZoomLevel() + 0.5); }
    else if (input.control && k === '-') { e.preventDefault(); wc.setZoomLevel(wc.getZoomLevel() - 0.5); }
    else if (input.control && k === '0') { e.preventDefault(); wc.setZoomLevel(0); }
  });
  win.on('close', e => { if (!quitting) { e.preventDefault(); win.hide(); } });
}

let pendingUpdate = null;   // version downloaded and waiting for a restart
// Before Lux reloads or restarts itself, the page notes the call you are in so it can
// rejoin it afterwards (preload.js, "Back to the call").
function rememberCall() {
  if (!win || win.isDestroyed()) return Promise.resolve();
  return Promise.race([win.webContents.executeJavaScript('window.__luxRejoin && window.__luxRejoin.save()').catch(() => {}),
    new Promise(r => setTimeout(r, 800))]);
}
async function restartToUpdate() { await rememberCall(); quitting = true; updates.restart(); }
function createTray() {
  tray = new Tray(ICON);
  tray.setToolTip(NAME);
  createTray.menu();
  tray.on('click', show);
}
createTray.menu = () => {
  if (!tray) return;
  tray.setContextMenu(Menu.buildFromTemplate([
    ...(pendingUpdate ? [{ label: `Update to ${pendingUpdate} (full restart)`, click: restartToUpdate }, { type: 'separator' }] : []),
    { label: `Open ${NAME}`, click: show },
    ...(opfill.available() ? [{ label: 'Fill login from 1Password', click: () => { show(); fillLogin(); } }] : []),
    { label: 'Edit Quick CSS', click: () => shell.openPath(QUICK_CSS) },
    { label: 'Reload', click: () => rememberCall().then(() => win.webContents.reload()) },
    ...(updates.enabled() ? [{ label: 'Check for updates', click: () => updates.check(true) }] : []),
    { label: 'Open quarantine folder', click: () => {
        fs.mkdirSync(QUARANTINE, { recursive: true }); shell.openPath(QUARANTINE); } },
    { type: 'separator' },
    { label: 'Quit', click: () => { quitting = true; app.quit(); } },
  ]));
};

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  // `lux --toggle-mute` / `lux --toggle-deafen` (bound to keys in KDE) reach the
  // running Lux here; a plain `lux` brings the window up.
  app.on('second-instance', (e, argv) => {
    const key = argv.includes('--toggle-mute') ? 'mute' : argv.includes('--toggle-deafen') ? 'deafen' : null;
    if (key && win) win.webContents.send('lux-hotkey', key);
    else show();
  });
  // Remove a share mic left behind by a crash before anything else starts.
  // Error pop-ups: the main answer is sending a diagnostics report, after showing it.
let lastOffer = 0;
async function offerDiag(title, detail, force) {
  if (!force && Date.now() - lastOffer < 60000) return;
  lastOffer = Date.now();
  console.log('lux: offering diagnostics:', title);
  const parent = win && !win.isDestroyed() ? win : undefined;
  const r = await dialog.showMessageBox(parent, { type: 'error', title: 'Lux', message: title,
    detail: detail + '\n\nSend an anonymous diagnostics report so it can be fixed? You will see it first.',
    buttons: ['Send diagnostics', 'Close'], defaultId: 0, cancelId: 1, noLink: true });
  if (r.response !== 0) return;
  let page = [];
  try { if (parent && !parent.webContents.isCrashed()) page = await parent.webContents.executeJavaScript('window.__luxDiag ? window.__luxDiag() : []'); } catch {}
  const text = await diag.report(app, page, title + ': ' + detail);
  const ok = await dialog.showMessageBox(parent, { type: 'info', title: 'Lux', message: 'This is what will be sent',
    detail: text, buttons: ['Send', 'Cancel'], defaultId: 0, cancelId: 1, noLink: true });
  if (ok.response !== 0) return;
  const sent = await diag.send(net, app, text);
  dialog.showMessageBox(parent, { type: sent ? 'info' : 'warning', title: 'Lux', message: sent ? 'Sent. Thank you!' : 'Could not send (offline?). Try later from Lux Plugins → Send diagnostics.' });
}

app.whenReady().then(() => { diag.start(THEME_DIR, { app, net, allowed: () => plugins.get().autoReports !== false });
  if (process.env.LUX_TEST_ERROR) setTimeout(() => { throw new Error('Test error (LUX_TEST_ERROR)'); }, 20000); shareaudio.unloadStale(); watchStyles(); createTray(); createWindow(); updates.start(version => {
    pendingUpdate = version;
    if (win) win.webContents.send('lux-update', version);
    createTray.menu();
  }); });
  app.on('before-quit', () => { quitting = true; });
  app.on('render-process-gone', (e, wc, d) => {
    diag.note('crash', `page process ${d.reason} (exit ${d.exitCode})`);
    if (d.reason !== 'clean-exit' && !quitting) offerDiag('The Fluxer page crashed', `It stopped (${d.reason}). Lux will reload it.`).then(() => { if (win && !win.isDestroyed()) win.reload(); });
  });
  app.on('child-process-gone', (e, d) => { if (d.reason !== 'clean-exit') diag.note('crash', `${d.type} process ${d.reason} (exit ${d.exitCode})`); });
  process.on('uncaughtException', err => {
    diag.note('lux error', err && err.stack || err); console.log('lux: uncaught:', err);
    offerDiag('Lux ran into an error', String(err && err.message || err));
  });
  app.on('will-quit', () => { shareaudio.stop(); diag.stop(); });
  // Browser sign-in (passkeys): the page asks to open fluxer.com/login in the real browser.
  ipcMain.handle('lux-holiday-answer', (e, key, yes) => {
    if (!win || e.sender !== win.webContents) return;
    holidays.answer(String(key), !!yes, () => applyStyles());
  });
  ipcMain.handle('lux-holiday-pending', e => (win && e.sender === win.webContents ? seasonCheckPending() : null));
  // What to install for hardware video on this PC, from its GPU maker and distro.
  ipcMain.handle('lux-hw-fix', async () => {
    let vendor = 0;
    try { vendor = ((await app.getGPUInfo('basic')).gpuDevice || []).find(g => g.active)?.vendorId || 0; } catch {}
    if (WIN) return null;   // Windows ships its own video drivers
    let os = '';
    try { os = fs.readFileSync('/etc/os-release', 'utf8'); } catch {}
    const like = /^(ID|ID_LIKE)=.*$/gm, ids = (os.match(like) || []).join(' ').toLowerCase();
    const pm = /arch|cachyos|manjaro|endeavour/.test(ids) ? 'pacman' : /fedora|rhel/.test(ids) ? 'dnf' : 'apt';
    const gpu = vendor === 0x8086 ? 'intel' : vendor === 0x1002 ? 'amd' : vendor === 0x10de ? 'nvidia' : 'unknown';
    const pkgs = {
      apt: { intel: 'intel-media-va-driver-non-free i965-va-driver vainfo', amd: 'mesa-va-drivers vainfo',
        nvidia: 'nvidia-vaapi-driver vainfo', unknown: 'intel-media-va-driver-non-free mesa-va-drivers vainfo' },
      pacman: { intel: 'intel-media-driver libva-utils', amd: 'mesa libva-utils',
        nvidia: 'libva-nvidia-driver libva-utils', unknown: 'intel-media-driver mesa libva-utils' },
      dnf: { intel: 'intel-media-driver libva-utils', amd: 'mesa-va-drivers-freeworld libva-utils',
        nvidia: 'libva-nvidia-driver libva-utils', unknown: 'intel-media-driver mesa-va-drivers libva-utils' },
    }[pm][gpu];
    const cmd = pm === 'apt' ? `sudo apt update && sudo apt install -y ${pkgs}`
      : pm === 'pacman' ? `sudo pacman -S --needed ${pkgs}` : `sudo dnf install -y ${pkgs}`;
    return { gpu, pm, cmd };
  });
  // Start-up check for what calls and screen share need (see deps.js).
  const fromWin = e => win && e.sender === win.webContents;
  ipcMain.handle('lux-deps', e => (fromWin(e) ? deps.check() : null));
  ipcMain.handle('lux-deps-install', e => (fromWin(e) ? deps.install() : null));
  ipcMain.handle('lux-driver-page', async e => {
    if (!fromWin(e)) return;
    const c = await deps.check();
    if (c.driverPage) shell.openExternal(c.driverPage);
  });
  ipcMain.handle('lux-relaunch', async e => {
    if (!fromWin(e)) return;
    await rememberCall(); quitting = true; app.relaunch(); app.quit();
  });
  ipcMain.handle('lux-copy', (e, text) => { if (win && e.sender === win.webContents) clipboard.writeText(String(text)); });
  ipcMain.handle('lux-update-restart', () => restartToUpdate());
  // A reload would drop the arrow; send it again once the page is back.
  ipcMain.handle('lux-update-pending', () => pendingUpdate);
  ipcMain.handle('lux-open', (e, url) => {
    if (typeof url === 'string' && /^https:\/\//i.test(url) && hostOk(url)) openExternal(url);
  });
  ipcMain.handle('lux-share-audio', (e, on) => {
    if (!win || e.sender !== win.webContents) return false;
    if (!on) { shareaudio.stop(); return true; }
    return shareaudio.start().catch(err => { console.log('lux: share audio failed:', err.message); return false; });
  });
  ipcMain.handle('lux-themes', (e, action, arg) => {
    if (!win || e.sender !== win.webContents) return null;
    return themeAction(action, arg).catch(err => { console.log('lux: theme action failed:', err.message); return null; });
  });
  ipcMain.handle('lux-plugins', async (e, action, arg) => {
    if (!win || e.sender !== win.webContents) return null;
    try {
      if (action === 'get') return plugins.get();
      if (action === 'set') return plugins.set(arg);
      if (action === 'translate') return await plugins.translate(net, arg);
      if (action === 'blurred') return plugins.blurList();
      if (action === 'blur') return plugins.setBlur(arg);
      if (action === 'diag') return await diag.report(app, arg && arg.page, arg && arg.comment);
      if (action === 'diag-send') return await diag.send(net, app, arg);
      if (action === 'holders') return await diag.holders(app);
      if (action === 'diag-offer') return offerDiag(String(arg && arg.title || 'Problem'), String(arg && arg.detail || ''), true);
    } catch (err) { console.log('lux: plugin action failed:', err.message); }
    return null;
  });
  ipcMain.on('lux-window', (e, action) => {
    if (!win || e.sender !== win.webContents) { e.returnValue = null; return; }
    if (action === 'frameless') { e.returnValue = themes.hideTitleBar(); return; }
    e.returnValue = null;
    if (action === 'minimize') win.minimize();
    else if (action === 'maximize') win.isMaximized() ? win.unmaximize() : win.maximize();
    else if (action === 'close') win.close();
  });
  app.on('window-all-closed', e => e.preventDefault());
}
