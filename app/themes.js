// Theme library for Lux's "Lux Themes" settings tab.
// Built-in themes ship in app/themes/; your own .css files go in ~/.config/lux/themes/.
// Each file starts with a BetterDiscord-style header (@name, @author, @description,
// @credit, @license). Several themes can be on at once; they stack in the order
// they were switched on. The shared wallpaper is exposed to every theme as
// var(--lux-wallpaper).
const fs = require('fs');
const os = require('os');
const path = require('path');

const BUILTIN_DIR = path.join(__dirname, 'themes');
const CONFIG_DIR = process.env.LUX_CONFIG || (process.platform === 'win32' ? path.join(process.env.APPDATA || os.homedir(), 'Lux') : path.join(os.homedir(), '.config', 'lux'));
const USER_DIR = path.join(CONFIG_DIR, 'themes');
const STATE = path.join(CONFIG_DIR, 'themes.json');
const WALL_CACHE = path.join(CONFIG_DIR, 'wallpaper-cache.jpg');

// First-run look: Ember over the bundled golden island wallpaper, title bar hidden.
const BUILTIN_WALL = 'builtin:golden-island.jpg';
const DEFAULT_STATE = { enabled: ['builtin:afterglow.css'], wallpaper: BUILTIN_WALL, hideTitleBar: true, opacity: 0.96 };

function loadState() {
  let s;
  try { s = JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch { s = { ...DEFAULT_STATE, enabled: [...DEFAULT_STATE.enabled] }; }
  if (!Array.isArray(s.enabled)) s.enabled = [];
  // Neon Drive (pink/cyan) was replaced by Afterglow (orange #ff6a2b).
  // Retired or renamed built-ins move to their replacement.
  const RENAMED = { 'builtin:neon-drive.css': 'builtin:afterglow.css', 'builtin:midnight.css': 'builtin:deep-pine.css',
    'builtin:frosted-glass.css': 'builtin:hoarfrost.css', 'builtin:clearvision.css': 'builtin:clear-water.css' };
  s.enabled = [...new Set(s.enabled.map(t => RENAMED[t] || t))];
  if (typeof s.wallpaper !== 'string') s.wallpaper = '';
  if (typeof s.hideTitleBar !== 'boolean') s.hideTitleBar = false;
  if (typeof s.opacity !== 'number') s.opacity = 0.8;
  return s;
}

function saveState(s) {
  fs.mkdirSync(CONFIG_DIR, { recursive: true });
  fs.writeFileSync(STATE, JSON.stringify(s, null, 2) + '\n');
}

function parseMeta(css) {
  const meta = {};
  const head = /^\s*\/\*\*([\s\S]*?)\*\//.exec(css);
  if (head) for (const m of head[1].matchAll(/@(\w+)[ \t]+([^\n]*)/g)) meta[m[1]] = m[2].trim();
  return meta;
}

function readDir(dir, source) {
  let files = [];
  try { files = fs.readdirSync(dir).filter(f => f.endsWith('.css')).sort(); } catch {}
  return files.map(f => {
    const file = path.join(dir, f);
    const meta = parseMeta(fs.readFileSync(file, 'utf8'));
    return { id: `${source}:${f}`, file, source, name: meta.name || f.replace(/\.css$/, ''),
             author: meta.author || '', description: meta.description || '',
             credit: meta.credit || '', license: meta.license || '',
             // "@slider opacity" in the header gives the theme an opacity slider.
             slider: meta.slider || '',
             // "@base warm" puts the shared body from themes/base/warm.css under the theme.
             // "@group church" lists the theme under Church year instead of Themes.
             group: meta.group === 'church' ? 'church' : '',
             base: /^[a-z-]+$/.test(meta.base || '') ? meta.base : '',
             // "@icon #light #dark" recolours the app icon while this theme is on top.
             icon: (meta.icon || '').split(/\s+/).filter(c => /^#[0-9a-f]{3,8}$/i.test(c)).slice(0, 2) };
  });
}

function all() {
  return [...readDir(BUILTIN_DIR, 'builtin'), ...readDir(USER_DIR, 'user')];
}

// For the settings tab: every theme plus its on/off state and stacking position.
function list() {
  const s = loadState();
  return {
    themes: all().map(t => ({ ...t, file: undefined, position: s.enabled.indexOf(t.id) + 1 })),
    wallpaper: s.wallpaper ? path.basename(s.wallpaper) : '',
    hideTitleBar: s.hideTitleBar,
    opacity: s.opacity,
    // The window is built once, so a changed title bar setting needs a restart.
    titleBarNow: TITLEBAR_AT_START,
  };
}

function setEnabled(id, on) {
  const s = loadState();
  s.enabled = s.enabled.filter(x => x !== id);
  if (on && all().some(t => t.id === id)) s.enabled.push(id);
  saveState(s);
}

function enabledList() { return [...loadState().enabled]; }
function setEnabledList(ids) {
  const s = loadState();
  const known = new Set(all().map(t => t.id));
  s.enabled = ids.filter(id => known.has(id));
  saveState(s);
}
function exists(id) { return all().some(t => t.id === id); }

function hideTitleBar() { return loadState().hideTitleBar; }
const TITLEBAR_AT_START = hideTitleBar();

function setHideTitleBar(on) {
  const s = loadState();
  s.hideTitleBar = on;
  saveState(s);
}

// Icon colours of the most recently enabled theme that has any, or null.
function iconColors() {
  const s = loadState(), by = new Map(all().map(t => [t.id, t]));
  for (const id of [...s.enabled].reverse()) {
    const t = by.get(id);
    if (t && t.icon.length === 2) return t.icon;
  }
  return null;
}

function setOpacity(v) {
  const s = loadState();
  s.opacity = Math.min(1, Math.max(0.3, Number(v) || 0.8));
  saveState(s);
}

function setWallpaper(file) {
  const s = loadState();
  s.wallpaper = file || '';
  saveState(s);
}

// The wallpaper as a data URL (Fluxer's page only allows data: images from us),
// scaled down once to 2560px wide and cached until the source file changes.
let wallMemo = { key: '', url: '' };
function wallpaperUrl() {
  let src = loadState().wallpaper;
  if (src === BUILTIN_WALL) src = path.join(__dirname, 'wallpapers', 'golden-island.jpg');
  if (!src || !fs.existsSync(src)) return '';
  const key = `${src}:${fs.statSync(src).mtimeMs}`;
  if (wallMemo.key === key) return wallMemo.url;
  let jpeg;
  try {
    // Shrink big images so the page stays light (Electron's own resizer, no ImageMagick).
    const { nativeImage } = require('electron');
    let img = nativeImage.createFromBuffer(fs.readFileSync(src));
    if (img.isEmpty()) throw new Error('not an image');
    const { width, height } = img.getSize();
    if (Math.max(width, height) > 2560) img = img.resize(width >= height ? { width: 2560, quality: 'best' } : { height: 2560, quality: 'best' });
    jpeg = img.toJPEG(85);
  } catch (e) { console.log('lux: wallpaper load failed:', e.message); return ''; }
  fs.mkdirSync(path.dirname(WALL_CACHE), { recursive: true });
  fs.writeFileSync(WALL_CACHE, jpeg);
  wallMemo = { key, url: 'data:image/jpeg;base64,' + jpeg.toString('base64') };
  return wallMemo.url;
}

// Stylesheets to inject, in order: the wallpaper variable, then each enabled theme.
function readBase(name) {
  try { return fs.readFileSync(path.join(BUILTIN_DIR, 'base', name + '.css'), 'utf8'); } catch { return ''; }
}

// The topmost enabled built-in theme that has a movable symbol (see decor.js), or ''.
function decorTheme() {
  for (const id of [...loadState().enabled].reverse()) {
    const m = /^builtin:([a-z-]+)\.css$/.exec(id);
    if (m && DECOR.has(m[1])) return m[1];
  }
  return '';
}
const DECOR = new Set(['christmas', 'st-patrick', 'good-friday', 'easter', 'ascension', 'pentecost', 'reformation', 'halloween']);

// Where each symbol was dragged to, and what was lit by hand today.
const DECOR_FILE = path.join(CONFIG_DIR, 'decor.json');
function decorState() { try { return JSON.parse(fs.readFileSync(DECOR_FILE, 'utf8')); } catch { return {}; } }
function saveDecor(next) {
  const s = decorState();
  if (next && typeof next.id === 'string' && DECOR.has(next.id)) {
    if (next.pos && Number.isFinite(next.pos.x) && Number.isFinite(next.pos.y))
      (s.pos = s.pos || {})[next.id] = { x: Math.min(1, Math.max(0, next.pos.x)), y: Math.min(1, Math.max(0, next.pos.y)) };
    if (next.pos === null && s.pos) delete s.pos[next.id];
    if (next.hand && typeof next.hand === 'object')
      (s.hand = s.hand || {})[next.id] = { date: String(next.hand.date || '').slice(0, 10), v: next.hand.v };
  }
  fs.mkdirSync(CONFIG_DIR, { recursive: true });
  fs.writeFileSync(DECOR_FILE, JSON.stringify(s) + '\n');
  return s;
}

function stylesheets() {
  const s = loadState();
  const byId = new Map(all().map(t => [t.id, t]));
  const enabled = s.enabled.map(id => byId.get(id)).filter(Boolean);
  // With every theme off, Fluxer's own blue/purple/pink colours would show; use Glass (black) instead.
  if (!enabled.length) { const a = byId.get('builtin:glass.css'); if (a) enabled.push(a); else return []; }
  const out = [`:root { --lux-opacity: ${s.opacity}; }`, readBase('sleek')];
  const url = wallpaperUrl();
  if (url) out.push(`:root { --lux-wallpaper: url("${url}"); }`);
  for (const t of enabled) {
    try { out.push((t.base ? readBase(t.base) + '\n' : '') + fs.readFileSync(t.file, 'utf8')); } catch {}
  }
  return out;
}

module.exports = { enabledList, setEnabledList, exists, CONFIG_DIR, USER_DIR, list, setEnabled, setWallpaper, stylesheets,
                   hideTitleBar, setHideTitleBar, setOpacity, iconColors, decorTheme, decorState, saveDecor };
