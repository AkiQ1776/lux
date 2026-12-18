// Holiday themes: works out the season of the church year (LCMS calendar, Lutheran Service Book) and,
// depending on the user's choice, asks to switch, switches by itself, or does nothing.
// Their own themes are remembered and come back when the season ends.
// Stored in ~/.config/lux/holidays.json.
const fs = require('fs');
const path = require('path');
const themes = require('./themes');

const FILE = path.join(themes.CONFIG_DIR, 'holidays.json');
const DAY = 86400000;

// Easter Sunday (Gregorian), anonymous computus.
function easter(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(y, month - 1, day);
}
const add = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const md = (y, m, d) => new Date(y, m - 1, d);

// Every season touching year y: [id, name, first day, last day].
function seasons(y) {
  const e = easter(y);
  const xmas = md(y, 12, 25);
  const advent = add(xmas, -((xmas.getDay() || 7) + 21));
  const reformation = add(md(y, 10, 31), -md(y, 10, 31).getDay());
  return [
    ['christmas', 'Christmas', md(y - 1, 12, 25), md(y, 1, 5)],
    ['epiphany', 'Epiphany', md(y, 1, 6), md(y, 1, 12)],
    // Holy Week comes before St. Patrick (March 17), which comes before the rest of Lent.
    ['palm-sunday', 'Palm Sunday', add(e, -7), add(e, -3)],
    ['good-friday', 'Good Friday', add(e, -2), add(e, -1)],
    ['st-patrick', 'St. Patrick\'s Day', md(y, 3, 17), md(y, 3, 17)],
    ['lent', 'Lent', add(e, -46), add(e, -8)],

    ['easter', 'Easter', e, add(e, 38)],
    ['ascension', 'Ascension', add(e, 39), add(e, 48)],
    ['pentecost', 'Pentecost', add(e, 49), add(e, 55)],
    ['trinity', 'Holy Trinity', add(e, 56), add(e, 62)],
    // Reformation Day is October 31; LCMS congregations keep it from Reformation Sunday,
    // the last Sunday in October. Halloween gets the days before that.
    ['halloween', 'Halloween', md(y, 10, 21), add(reformation, -1)],
    ['reformation', 'Reformation', reformation, md(y, 10, 31)],
    ['all-saints', 'All Saints', md(y, 11, 1), md(y, 11, 2)],
    ['advent', 'Advent', advent, md(y, 12, 24)],
    ['christmas', 'Christmas', xmas, md(y + 1, 1, 5)],
  ];
}

function current(now = new Date()) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  for (const [id, name, from, to] of seasons(today.getFullYear())) {
    if (today >= from && today <= to) {
      const until = to.toLocaleDateString('en-US', { month: 'long', day: 'numeric' });
      return { id, name, until, key: `${id}-${from.toISOString().slice(0, 10)}`, theme: `builtin:${id}.css` };
    }
  }
  return null;
}

function load() {
  let s = {};
  try { s = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch {}
  if (!['ask', 'auto', 'off'].includes(s.mode)) s.mode = 'ask';
  return s;
}
function save(s) {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(s, null, 2) + '\n');
}

function mode() { return load().mode; }
function setMode(m) { const s = load(); if (['ask', 'auto', 'off'].includes(m)) s.mode = m; save(s); }

// Put the holiday theme on, remembering what was there (only the first time in a row of seasons).
function use(h) {
  const s = load();
  const prev = s.switched ? s.switched.prev : themes.enabledList();
  themes.setEnabledList([h.theme]);
  s.switched = { key: h.key, theme: h.theme, prev };
  s.answered = h.key;
  save(s);
}

function restore(s) {
  // Only if they still have the holiday theme on; if they changed themes themselves, leave it.
  const now = themes.enabledList();
  if (now.length === 1 && now[0] === s.switched.theme) themes.setEnabledList(s.switched.prev);
  s.switched = null;
}

// Called on start and every hour. Returns the season to ask about, or null.
// changed() is called when the themes on screen were switched.
function check(changed) {
  const s = load();
  const h = current();
  if (s.switched && (!h || s.switched.key !== h.key)) {
    if (!h || s.mode === 'off' || s.answered === (h && h.key)) { restore(s); save(s); changed(); }
  }
  if (!h || s.mode === 'off' || s.answered === h.key) return null;
  if (!themes.exists(h.theme)) return null;
  if (s.mode === 'auto') { use(h); changed(); return null; }
  return h;
}

// The user's reply to the question.
function answer(key, yes, changed) {
  const h = current();
  if (!h || h.key !== key) return;
  if (yes) use(h);
  else {
    const s = load();
    s.answered = key;
    if (s.switched) restore(s);
    save(s);
  }
  changed();
}

// What the theme's symbol needs to know about today, e.g. how many Advent candles burn.
function decorInfo(now = new Date()) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const y = today.getFullYear(), e = easter(y);
  const xmas = md(y, 12, 25), advent = add(xmas, -((xmas.getDay() || 7) + 21));
  const days = (a, b) => Math.round((b - a) / DAY);
  // One more candle on each Sunday of Advent; the white Christ candle on Christmas Eve.
  const adventCandles = today < advent ? 0 : Math.min(4, Math.floor(days(advent, today) / 7) + 1);
  // The forty days of Lent leave out Sundays.
  let lentDay = 0;
  if (today >= add(e, -46) && today < add(e, -7)) for (let d = add(e, -46); d <= today && d < add(e, -7); d = add(d, 1)) if (d.getDay() !== 0) lentDay++;
  return { date: today.toISOString().slice(0, 10), weekday: today.getDay(), adventCandles,
    christEve: today.getMonth() === 11 && today.getDate() === 24, lentDay,
    holySaturday: days(e, today) === -1 };
}

module.exports = { current, check, answer, mode, setMode, seasons, easter, decorInfo };
