// Screen-share audio without Lux's own sound. While a share with audio is live, this
// creates a virtual PipeWire microphone, "Lux Share Audio", and links every app's
// playback into it except Lux's. The page sends that mic as the stream's audio, so
// viewers hear your games and music but not the call coming back to them.
const { execFile, execFileSync } = require('child_process');

const SINK = 'lux_share';
let moduleId = null, timer = null;

function run(cmd, args) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: 10000, maxBuffer: 64 << 20 }, (err, out, errOut) =>
      err ? reject(new Error((errOut || err.message).trim())) : resolve(out));
  });
}

function unloadStale() {
  try {
    const mods = execFileSync('pactl', ['list', 'modules', 'short'], { encoding: 'utf8', timeout: 5000 });
    for (const line of mods.split('\n')) {
      if (line.includes(`sink_name=${SINK}`)) {
        execFileSync('pactl', ['unload-module', line.split('\t')[0]], { timeout: 5000 });
      }
    }
  } catch {}
}

function isLux(props) {
  return props['application.name'] === 'Lux' || props['node.name'] === SINK;
}

// Link any new playback stream into the virtual mic (left to left, right to right).
async function sync() {
  const objs = JSON.parse(await run('pw-dump', []));
  const nodes = objs.filter(o => o.type === 'PipeWire:Interface:Node');
  const ports = objs.filter(o => o.type === 'PipeWire:Interface:Port');
  const links = new Set(objs.filter(o => o.type === 'PipeWire:Interface:Link')
    .map(o => `${o.info.output_port_id}>${o.info.input_port_id}`));
  const target = nodes.find(n => n.info?.props?.['node.name'] === SINK);
  if (!target) return;
  const inputs = {};
  for (const p of ports) {
    if (p.info.direction === 'input' && p.info.props['node.id'] === target.id) {
      inputs[p.info.props['audio.channel']] = p.id;
    }
  }
  const sources = new Set(nodes
    .filter(n => n.info?.props?.['media.class'] === 'Stream/Output/Audio' && !isLux(n.info.props))
    .map(n => n.id));
  for (const p of ports) {
    if (p.info.direction !== 'output' || !sources.has(p.info.props['node.id'])) continue;
    const ch = p.info.props['audio.channel'];
    const dests = ch === 'MONO' ? [inputs.FL, inputs.FR] : [inputs[ch]];
    for (const d of dests) {
      if (d != null && !links.has(`${p.id}>${d}`)) {
        await run('pw-link', [String(p.id), String(d)]).catch(() => {});
      }
    }
  }
}

async function start() {
  if (timer) return true;
  unloadStale();
  moduleId = (await run('pactl', ['load-module', 'module-null-sink',
    'media.class=Audio/Source/Virtual', `sink_name=${SINK}`,
    'channel_map=front-left,front-right',
    'sink_properties=device.description=Lux-Share-Audio'])).trim();
  await new Promise(r => setTimeout(r, 300));
  await sync();
  timer = setInterval(() => sync().catch(() => {}), 1000);
  return true;
}

function stop() {
  clearInterval(timer);
  timer = null;
  if (moduleId) {
    try { execFileSync('pactl', ['unload-module', moduleId], { timeout: 5000 }); } catch {}
    moduleId = null;
  }
}

// Windows: no PulseAudio. Screen-share audio comes from the system loopback (main.js) instead.
if (process.platform === 'win32') module.exports = { start: async () => false, stop() {}, unloadStale() {} };
else module.exports = { start, stop, unloadStale };
