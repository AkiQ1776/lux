// Settings for Lux's built-in plugins (the "Lux Plugins" settings tab),
// stored in ~/.config/lux/plugins.json.
const fs = require('fs');
const os = require('os');
const path = require('path');

const CONFIG_DIR = process.env.LUX_CONFIG || (process.platform === 'win32' ? path.join(process.env.APPDATA || os.homedir(), 'Lux') : path.join(os.homedir(), '.config', 'lux'));
const FILE = path.join(CONFIG_DIR, 'plugins.json');

const DEFAULTS = {
  silentTyping: true,
  translate: true,
  volumeBox: true,
  followDevice: true,
  lightShare: true,
  blurMedia: true,
  cleanLinks: true,
  xLinks: true,
  hideBluesky: true,
  autoReports: true,
  focus: { now: false, scheduled: false, from: '23:00', to: '08:00', allow: [] },
};

let cache = null;

function get() {
  if (cache) return cache;
  let s = {};
  try { s = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch {}
  cache = { ...DEFAULTS, ...s, focus: { ...DEFAULTS.focus, ...(s.focus || {}) } };
  return cache;
}

// Takes the whole settings object back from the tab, keeping only known fields.
function set(next) {
  const cur = get();
  const f = (next && next.focus) || {};
  const time = (v, d) => (/^\d{2}:\d{2}$/.test(v) ? v : d);
  cache = {
    silentTyping: next && typeof next.silentTyping === 'boolean' ? next.silentTyping : cur.silentTyping,
    translate: next && typeof next.translate === 'boolean' ? next.translate : cur.translate,
    volumeBox: next && typeof next.volumeBox === 'boolean' ? next.volumeBox : cur.volumeBox,
    followDevice: next && typeof next.followDevice === 'boolean' ? next.followDevice : cur.followDevice,
    lightShare: next && typeof next.lightShare === 'boolean' ? next.lightShare : cur.lightShare,
    blurMedia: next && typeof next.blurMedia === 'boolean' ? next.blurMedia : cur.blurMedia,
    cleanLinks: next && typeof next.cleanLinks === 'boolean' ? next.cleanLinks : cur.cleanLinks,
    autoReports: next && typeof next.autoReports === 'boolean' ? next.autoReports : cur.autoReports,
    xLinks: next && typeof next.xLinks === 'boolean' ? next.xLinks : cur.xLinks,
    hideBluesky: next && typeof next.hideBluesky === 'boolean' ? next.hideBluesky : cur.hideBluesky,
    focus: {
      now: typeof f.now === 'boolean' ? f.now : cur.focus.now,
      scheduled: typeof f.scheduled === 'boolean' ? f.scheduled : cur.focus.scheduled,
      from: time(f.from, cur.focus.from),
      to: time(f.to, cur.focus.to),
      allow: Array.isArray(f.allow) ? f.allow.map(String).map(s => s.trim()).filter(Boolean).slice(0, 50) : cur.focus.allow,
    },
  };
  fs.mkdirSync(CONFIG_DIR, { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(cache, null, 2) + '\n');
  return cache;
}

// English translation through Google's free endpoint. Only the clicked message is sent.
async function translate(net, text) {
  const q = String(text || '').slice(0, 4000);
  if (!q.trim()) return null;
  const url = 'https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=en&dt=t&q='
    + encodeURIComponent(q);
  const r = await net.fetch(url);
  if (!r.ok) throw new Error(`translate HTTP ${r.status}`);
  const j = await r.json();
  return { text: (j[0] || []).map(x => x[0]).join(''), from: j[2] || '' };
}

// Pictures and videos you blurred, by address (without the size part), newest last.
const BLUR_FILE = path.join(CONFIG_DIR, 'blurred.json');
let blurred = null;
function blurList() {
  if (!blurred) { try { blurred = JSON.parse(fs.readFileSync(BLUR_FILE, 'utf8')); } catch {} }
  if (!Array.isArray(blurred)) blurred = [];
  return blurred;
}
function setBlur(arg) {
  const key = String((arg && arg.key) || '').slice(0, 600);
  if (!key) return blurList();
  blurred = blurList().filter(k => k !== key);
  if (arg.on) blurred.push(key);
  blurred = blurred.slice(-5000);
  fs.mkdirSync(CONFIG_DIR, { recursive: true });
  fs.writeFileSync(BLUR_FILE, JSON.stringify(blurred) + '\n');
  return blurred;
}

module.exports = { get, set, translate, blurList, setBlur };
