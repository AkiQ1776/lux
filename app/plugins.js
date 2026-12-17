// Settings for Lux's built-in plugins (the "Lux Plugins" settings tab),
// stored in ~/.config/lux/plugins.json.
const fs = require('fs');
const os = require('os');
const path = require('path');

const CONFIG_DIR = process.env.LUX_CONFIG || path.join(os.homedir(), '.config', 'lux');
const FILE = path.join(CONFIG_DIR, 'plugins.json');

const DEFAULTS = {
  silentTyping: true,
  translate: true,
  volumeBox: true,
  followDevice: true,
  xLinks: true,
  hideBluesky: true,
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

module.exports = { get, set, translate };
