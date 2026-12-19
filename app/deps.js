// Start-up check: does this PC have what calls and screen share need? On Linux that is the
// graphics chip's video driver (hardware video, so calls and streams don't load the processor),
// the PipeWire tools and pactl (stream sound), and the screen-share portal for the desktop.
// Whatever is missing can be installed with one click (a system password prompt via pkexec).
// On Windows only the graphics driver matters; Lux links to the maker's download page.
// Package names come from the fixed tables below, never from the page.
const fs = require('fs');
const { execFile } = require('child_process');
const { app } = require('electron');

const WIN = process.platform === 'win32';
const has = p => { try { fs.accessSync(p); return true; } catch { return false; } };
const anyOf = list => list.some(has);
const LIBDIRS = ['/usr/lib/x86_64-linux-gnu/dri', '/usr/lib64/dri', '/usr/lib/dri', '/usr/lib/aarch64-linux-gnu/dri'];
const BINDIRS = ['/usr/bin', '/bin', '/usr/local/bin'];
const bin = name => anyOf(BINDIRS.map(d => `${d}/${name}`));

const PKG = {
  apt: { amd: 'mesa-va-drivers', intel: 'intel-media-va-driver-non-free i965-va-driver', nvidia: 'nvidia-vaapi-driver',
    pactl: 'pulseaudio-utils', pw: 'pipewire-bin', portal: 'xdg-desktop-portal' },
  pacman: { amd: 'mesa', intel: 'intel-media-driver', nvidia: 'libva-nvidia-driver',
    pactl: 'libpulse', pw: 'pipewire', portal: 'xdg-desktop-portal' },
  dnf: { amd: 'mesa-va-drivers', intel: 'intel-media-driver', nvidia: 'libva-nvidia-driver',
    pactl: 'pulseaudio-utils', pw: 'pipewire-utils', portal: 'xdg-desktop-portal' },
};
const DRIVER_PAGES = {
  amd: 'https://www.amd.com/en/support/download/drivers.html',
  intel: 'https://www.intel.com/content/www/us/en/support/detect.html',
  nvidia: 'https://www.nvidia.com/en-us/drivers/',
};

async function gpuMaker() {
  let vendor = 0;
  try { vendor = ((await app.getGPUInfo('basic')).gpuDevice || []).find(g => g.active)?.vendorId || 0; } catch {}
  return vendor === 0x8086 ? 'intel' : vendor === 0x1002 ? 'amd' : vendor === 0x10de ? 'nvidia' : 'unknown';
}

function packageManager() {
  let os = '';
  try { os = fs.readFileSync('/etc/os-release', 'utf8'); } catch {}
  const ids = (os.match(/^(ID|ID_LIKE)=.*$/gm) || []).join(' ').toLowerCase();
  return /arch|cachyos|manjaro|endeavour/.test(ids) ? 'pacman' : /fedora|rhel|nobara/.test(ids) ? 'dnf'
    : /debian|ubuntu|mint|pop|zorin|elementary/.test(ids) ? 'apt' : '';
}

// The portal backend that draws the screen picker for this desktop.
function portalBackend(pm) {
  const de = (process.env.XDG_CURRENT_DESKTOP || '').toLowerCase();
  const name = /kde/.test(de) ? 'kde' : /gnome|unity|ubuntu|pop|cosmic/.test(de) ? 'gnome'
    : /sway|hyprland|wlroots|river|niri/.test(de) ? (/hyprland/.test(de) ? 'hyprland' : 'wlr') : 'gtk';
  const pkg = 'xdg-desktop-portal-' + name;
  return { name, pkg: pm === 'apt' && name === 'hyprland' ? 'xdg-desktop-portal-wlr' : pkg };
}

// What's missing, and the one command that installs it. { missing: [{ what, why }], cmd, pm, gpu }
async function check() {
  // Dummy-only test switch: pretend the video driver is missing (install() then never runs pkexec).
  if (process.env.LUX_TEST_DEPS) return { pm: 'apt', gpu: 'amd', test: true, pkexec: true, cmd: 'true', shown: 'sudo sh -c "apt-get install -y mesa-va-drivers"',
    missing: [{ what: 'Video driver for your graphics chip', why: 'calls and streams are decoded by the processor, which makes them slow and heats the PC' }] };
  const gpu = await gpuMaker();
  if (WIN) return { win: true, gpu, driverPage: DRIVER_PAGES[gpu] || null, missing: [] };
  const pm = packageManager();
  const missing = [], pkgs = [];
  const need = (what, why, pkg) => { missing.push({ what, why }); if (pkg) pkgs.push(pkg); };
  const drv = { amd: ['radeonsi_drv_video.so'], intel: ['iHD_drv_video.so', 'i965_drv_video.so'], nvidia: ['nvidia_drv_video.so'] }[gpu];
  if (drv && !anyOf(LIBDIRS.flatMap(d => drv.map(f => `${d}/${f}`))))
    need('Video driver for your graphics chip', 'calls and streams are decoded by the processor, which makes them slow and heats the PC', pm && PKG[pm][gpu]);
  if (!bin('pactl')) need('pactl', 'your stream would have no sound', pm && PKG[pm].pactl);
  if (!bin('pw-dump') || !bin('pw-link')) need('PipeWire tools', 'your stream would have no sound', pm && PKG[pm].pw);
  const wayland = (process.env.XDG_SESSION_TYPE || '') === 'wayland' || !!process.env.WAYLAND_DISPLAY;
  if (wayland) {
    const portalDirs = ['/usr/share/xdg-desktop-portal/portals'];
    const be = portalBackend(pm);
    if (!anyOf(['/usr/libexec/xdg-desktop-portal', '/usr/lib/xdg-desktop-portal', '/usr/lib/x86_64-linux-gnu/xdg-desktop-portal']))
      need('Screen-share portal', 'screen share cannot start', pm && PKG[pm].portal);
    const backends = ['kde', 'gnome', 'wlr', 'hyprland', 'gtk', 'cosmic', 'xapp'];
    if (!anyOf(portalDirs.flatMap(d => backends.map(b => `${d}/${b}.portal`))))
      need('Screen picker for your desktop', 'screen share cannot pick a screen', pm && be.pkg);
  }
  const list = [...new Set(pkgs.join(' ').split(' ').filter(Boolean))].join(' ');
  const cmd = !list ? '' : pm === 'apt' ? `apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y ${list}`
    : pm === 'pacman' ? `pacman -S --needed --noconfirm ${list}` : `dnf install -y ${list}`;
  return { pm, gpu, missing, cmd, shown: cmd ? 'sudo sh -c ' + JSON.stringify(cmd) : '', pkexec: bin('pkexec') };
}

// Install what check() found, behind the system password prompt. Re-checks itself, so the page
// can't choose what gets installed. Resolves { ok, error }.
async function install() {
  const c = await check();
  if (!c.cmd) return { ok: true };
  if (c.test) return { ok: false, error: 'cancelled', shown: c.shown };
  if (!c.pkexec) return { ok: false, error: 'no-pkexec', shown: c.shown };
  return new Promise(resolve => execFile('pkexec', ['sh', '-c', c.cmd], { timeout: 15 * 60000, maxBuffer: 16 << 20 }, err => {
    if (!err) return resolve({ ok: true });
    // 126/127: the password prompt was closed or refused.
    resolve({ ok: false, error: err.code === 126 || err.code === 127 ? 'cancelled' : String(err.message).slice(-300), shown: c.shown });
  }));
}

module.exports = { check, install, DRIVER_PAGES };
