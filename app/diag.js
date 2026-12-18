// Anonymous diagnostics: what Lux needs to know to fix a problem, and nothing about who sent it.
// Kept: Lux/Electron version, distro, desktop session, GPU and its video features, codec and
// microphone checks, and the last errors and crashes. Removed: names, accounts, messages,
// links, IDs, IP addresses and home folders. Sent only when the user clicks Send, after they
// have seen the full text, to the developer's ntfy.sh topic.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const TOPIC = 'lux-diag-7frdtf6fgwm2t4zb5tknrb';
const LOG_MAX = 60;
const log = [];
let flagFile = '';
let ctx = null;   // { app, net, allowed() } once start() has them

// Automatic error reports: crashes and Lux's own errors are sent on their own (when the
// "Send error reports automatically" switch is on), scrubbed like every report.
// Errors are gathered for 10 s into one report; the same error goes out at most once a day,
// and no more than 6 reports a day leave this PC.
const AUTO_KINDS = /^(crash|lux error|lux page error)$/;
let pending = null, sentFile = '';
function autoQueue(kind, text) {
  if (!ctx || !AUTO_KINDS.test(kind)) return;
  (pending = pending || new Set()).add(kind + ': ' + text.replace(/\d+/g, '#').slice(0, 120));
  if (pending.size === 1) setTimeout(autoSend, 10000);
}
async function autoSend() {
  const sigs = [...pending]; pending = null;
  try {
    if (!ctx.allowed()) return;
    const day = new Date().toISOString().slice(0, 10);
    let sent = {}; try { sent = JSON.parse(fs.readFileSync(sentFile, 'utf8')); } catch {}
    if (sent.day !== day) sent = { day, sigs: [] };
    const fresh = sigs.filter(s => !sent.sigs.includes(s));
    if (!fresh.length || sent.sigs.length >= 30 || (sent.count || 0) >= 6) return;
    const text = (await report(ctx.app, null, null)).replace('== Lux diagnostics ==', '== Lux automatic error report ==');
    if (await send(ctx.net, ctx.app, text, 'automatic error report')) {
      sent.sigs.push(...fresh); sent.count = (sent.count || 0) + 1;
      fs.writeFileSync(sentFile, JSON.stringify(sent));
    }
  } catch (e) { console.log('lux: auto report failed:', e.message); }
}

// Mask anything that could point to a person.
function scrub(s) {
  return String(s)
    .replace(/https?:\/\/[^\s'")]+/g, u => { try { return new URL(u).hostname + '/…'; } catch { return '<link>'; } })
    .replace(/\/home\/[^/\s]+/g, '~').replace(new RegExp(os.homedir().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'), '~')
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '<email>')
    .replace(/\b\d{1,3}(\.\d{1,3}){3}\b/g, '<ip>')
    .replace(/\b[0-9a-f]{24,}\b/gi, '<hex>')
    .replace(/\b\d{12,}\b/g, '<id>')
    .replace(new RegExp('\\b' + os.userInfo().username + '\\b', 'g'), '<user>')
    .replace(new RegExp('\\b' + os.hostname().replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'g'), '<host>');
}

// Remember recent problems; the same line repeated only counts up.
function note(kind, msg) {
  const text = scrub(msg).slice(0, 220);
  const last = log[log.length - 1];
  if (last && last.text === text) { last.n++; return; }
  log.push({ t: new Date().toISOString().slice(11, 19), kind, text, n: 1 });
  if (log.length > LOG_MAX) log.shift();
  autoQueue(kind, text);
}

// A flag file that exists while Lux runs: if it's still there at start, the last run crashed.
function start(configDir, c) {
  if (c) ctx = c;
  sentFile = path.join(configDir, 'auto-reports.json');
  flagFile = path.join(configDir, 'running');
  try { if (fs.existsSync(flagFile)) note('unclean exit', 'the previous run ended without closing (crash, forced stop or logout)'); } catch {}
  try { fs.mkdirSync(configDir, { recursive: true }); fs.writeFileSync(flagFile, String(Date.now())); } catch {}
}
function stop() { try { fs.unlinkSync(flagFile); } catch {} }

async function system(app) {
  const lines = [];
  let distro = '';
  try { distro = /^PRETTY_NAME="?([^"\n]*)/m.exec(fs.readFileSync('/etc/os-release', 'utf8'))[1]; } catch {}
  lines.push(`Lux ${app.getVersion()} · Electron ${process.versions.electron} · Chrome ${process.versions.chrome}`);
  if (process.platform === 'win32') {
    const b = +os.release().split('.')[2] || 0;
    lines.push(`System: Windows ${b >= 22000 ? 11 : 10} (build ${os.release()})`);
  } else lines.push(`System: ${distro || 'Linux'} · kernel ${os.release()} · ${process.env.XDG_SESSION_TYPE || '?'} · ${process.env.XDG_CURRENT_DESKTOP || '?'}`);
  lines.push(`PC: ${os.cpus().length} threads, ${Math.round(os.totalmem() / 2 ** 30)} GB RAM (${Math.round(os.freemem() / 2 ** 30)} GB free) · Lux using ${Math.round(app.getAppMetrics().reduce((a, m) => a + m.memory.workingSetSize, 0) / 1024)} MB · up ${Math.round(process.uptime() / 60)} min`);
  try {
    const g = await app.getGPUInfo('basic');
    for (const d of g.gpuDevice || [])
      lines.push(`GPU${d.active ? ' (in use)' : ''}: vendor 0x${d.vendorId.toString(16)} device 0x${d.deviceId.toString(16)}${d.driverVendor ? ' · ' + d.driverVendor + ' ' + (d.driverVersion || '') : ''}`);
  } catch {}
  try {
    const f = app.getGPUFeatureStatus();
    lines.push('GPU features: ' + ['gpu_compositing', 'video_decode', 'video_encode', 'webgl', 'rasterization'].map(k => `${k}=${f[k]}`).join(' '));
  } catch {}
  if (process.platform === 'win32') return lines;
  for (const [bin, label] of [['/usr/bin/vainfo', 'vainfo'], ['/usr/bin/pactl', 'pactl'], ['/usr/bin/pw-cli', 'pipewire']])
    lines.push(`${label}: ${fs.existsSync(bin) ? 'installed' : 'missing'}`);
  const va = [];
  for (const dir of ['/usr/lib/x86_64-linux-gnu/dri', '/usr/lib/dri'])
    try { va.push(...fs.readdirSync(dir).filter(f => /_drv_video\.so$/.test(f))); } catch {}
  lines.push('VA drivers: ' + ([...new Set(va)].join(' ') || 'none'));
  return lines;
}

// Other programs holding the mic or camera (a common reason for silence or a black camera).
function run(cmd, args) {
  return new Promise(r => execFile(cmd, args, { timeout: 3000 }, (e, out) => r(e ? '' : String(out))));
}
async function holders(app) {
  const own = new Set(app.getAppMetrics().map(m => m.pid).concat(process.pid));
  const mic = new Set(), cam = new Set();
  if (process.platform === 'win32') {
    // Windows records which programs are using the mic/camera right now: LastUsedTimeStop = 0.
    for (const [kind, set] of [['microphone', mic], ['webcam', cam]]) {
      const out = await run('reg', ['query', `HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\${kind}`, '/s', '/v', 'LastUsedTimeStop']);
      let key = '';
      for (const line of out.split(/\r?\n/)) {
        if (/^HKEY_/.test(line)) key = line.trim();
        else if (/LastUsedTimeStop\s+REG_QWORD\s+0x0\s*$/.test(line)) {
          const name = key.split('\\').pop().replace(/#/g, '\\').split('\\').pop().replace(/\.exe$/i, '');
          if (!/^lux$/i.test(name)) set.add(name);
        }
      }
    }
    return { mic: [...mic], cam: [...cam] };
  }
  // Recording streams in PipeWire/PulseAudio, named by the app that opened them.
  for (const block of (await run('pactl', ['list', 'source-outputs'])).split(/\n(?=Source Output #)/)) {
    const name = /application\.name = "([^"]*)"/.exec(block), pid = /application\.process\.id = "(\d+)"/.exec(block);
    if (!name || (pid && own.has(+pid))) continue;
    if (/^(lux|electron|chromium)$/i.test(name[1]) && pid && own.has(+pid)) continue;
    mic.add(name[1] + (pid ? ` (pid ${pid[1]})` : ''));
  }
  // Cameras: any of this user's processes with /dev/video* open.
  for (const pid of fs.readdirSync('/proc').filter(p => /^\d+$/.test(p))) {
    if (own.has(+pid)) continue;
    let fds; try { fds = fs.readdirSync(`/proc/${pid}/fd`); } catch { continue; }
    for (const fd of fds) {
      let t; try { t = fs.readlinkSync(`/proc/${pid}/fd/${fd}`); } catch { continue; }
      if (/^\/dev\/video\d+$/.test(t)) {
        let comm = '?'; try { comm = fs.readFileSync(`/proc/${pid}/comm`, 'utf8').trim(); } catch {}
        cam.add(`${comm} (pid ${pid})`); break;
      }
    }
  }
  return { mic: [...mic], cam: [...cam] };
}

// page: what the renderer measured (codecs, devices, mic level). Builds the text the user sees.
async function report(app, page, comment) {
  const out = ['== Lux diagnostics ==', ...(await system(app))];
  if (page) {
    out.push('', '== In Fluxer ==');
    for (const l of [].concat(page).slice(0, 30)) out.push(scrub(l).slice(0, 200));
  }
  const h = await holders(app).catch(() => ({ mic: [], cam: [] }));
  out.push('', '== Other apps using the mic / camera ==',
    'Mic: ' + (h.mic.join(', ') || 'none'), 'Camera: ' + (h.cam.join(', ') || 'none'));
  const p = [].concat(page || []).join('\n');
  const micBad = /Mic test: (failed|.*(SILENT|MUTED))/.test(p), camBad = /Camera test: (BUSY|failed|.*BLACK)/.test(p);
  if (micBad || camBad) {
    const what = [micBad && 'microphone', camBad && 'camera'].filter(Boolean).join(' and ');
    const busy = [...(micBad ? h.mic : []), ...(camBad ? h.cam : [])];
    out.push('', `WARNING: the ${what} is not picking up${micBad ? ' (did you talk during the check?)' : ''}.` + (busy.length
      ? ` It may be taken by another app: ${busy.join(', ')}. Close it (Discord, Fluxer's own app, OBS, Zoom, a browser tab with a call), then check again.`
      : ' No other app seems to hold it: check the mute switch or key, the input chosen in Fluxer Settings → Voice, and that the device is plugged in.'));
  }
  out.push('', `== Recent problems (${log.length}) ==`);
  for (const e of log.slice(-25)) out.push(`${e.t} ${e.kind}${e.n > 1 ? ' ×' + e.n : ''}: ${e.text}`);
  if (comment) out.push('', '== What happened (from the user) ==', scrub(comment).slice(0, 600));
  return out.join('\n').slice(0, 3900);
}

function send(net, app, text, what = 'diagnostics') {
  return new Promise(resolve => {
    const req = net.request({ method: 'POST', url: 'https://ntfy.sh/' + TOPIC });
    req.setHeader('Title', `Lux ${app.getVersion()} ${what} (${process.platform === 'win32' ? 'Windows' : 'Linux'})`);
    req.setHeader('Tags', 'wrench');
    req.on('response', r => { r.on('data', () => {}); r.on('end', () => resolve(r.statusCode === 200)); });
    req.on('error', () => resolve(false));
    req.end(String(text).slice(0, 3900));
  });
}

module.exports = { note, start, stop, report, send, scrub, holders };
