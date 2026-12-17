// 1Password fill for Lux. Asks the 1Password CLI (`op`, unlocked through the desktop
// app's own prompt) for the newest Fluxer login, then fills whatever the visible login
// step asks for: email, password or 2FA code. Nothing is stored by Lux.
const { execFile } = require('child_process');

const HOSTS = ['fluxer.com', 'fluxer.app'];

// True when the 1Password CLI is installed; the fill option is hidden otherwise.
function available() {
  return (process.env.PATH || '').split(':').some(d => {
    try { require('fs').accessSync(require('path').join(d, 'op'), require('fs').constants.X_OK); return true; } catch { return false; }
  });
}

const FILL_JS = `((data) => {
  const vis = el => el && !el.disabled && !el.readOnly && el.offsetParent !== null
    && el.getBoundingClientRect().width > 0;
  const q = s => [...document.querySelectorAll(s)].filter(vis);
  const set = (el, value) => {
    if (!el || value == null) return false;
    el.focus();
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')
      || Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    setter.set.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  };
  const otpSel = 'input[autocomplete="one-time-code"], input[name*="code" i], input[id*="otp" i], input[name*="otp" i], input[name*="totp" i]';
  let filled = [];
  const otp = q(otpSel)[0];
  if (otp && data.otp) { set(otp, data.otp); filled.push('code'); }
  // Never type the email into a 2FA code box.
  const user = otp ? null : q('input[type="email"], input[autocomplete="username"], input[autocomplete="email"], input[name="email"], input[name="username"]')[0];
  if (user && set(user, data.username)) filled.push('email');
  const pass = q('input[type="password"]')[0];
  if (pass && set(pass, data.password)) filled.push('password');
  // Email-only step: press its Continue button so the password step appears.
  if (user && !pass && !otp) {
    const form = user.form;
    const btn = form && [...form.querySelectorAll('button')].find(b => b.type === 'submit' || /continue|next/i.test(b.textContent));
    // Give the page a moment to register the typed email before submitting.
    setTimeout(() => { if (btn) btn.click(); else if (form) form.requestSubmit(); }, 400);
  }
  return filled.join(', ');
})(__DATA__)`;

function op(args) {
  return new Promise((resolve, reject) => {
    execFile('op', args, { timeout: 120000, maxBuffer: 8 << 20 }, (err, out, errOut) => {
      if (err) reject(new Error((errOut || err.message).trim().slice(0, 200)));
      else resolve(out);
    });
  });
}

function matches(item) {
  return (item.urls || []).some(u => {
    let host = '';
    try { host = new URL(u.href.includes('://') ? u.href : 'https://' + u.href).hostname; } catch {}
    return HOSTS.some(h => host === h || host.endsWith('.' + h));
  });
}

async function fill(webContents) {
  const items = JSON.parse(await op(['item', 'list', '--categories', 'Login', '--format', 'json']))
    .filter(matches)
    .sort((a, b) => (b.updated_at || '').localeCompare(a.updated_at || ''));
  if (!items.length) throw new Error('No Fluxer login found in 1Password');
  const item = JSON.parse(await op(['item', 'get', items[0].id, '--reveal', '--format', 'json']));
  const field = purpose => (item.fields || []).find(f => f.purpose === purpose)?.value;
  const data = { username: field('USERNAME'), password: field('PASSWORD') };
  const totp = (item.fields || []).find(f => f.type === 'OTP');
  if (totp) data.otp = totp.totp || (await op(['item', 'get', items[0].id, '--otp'])).trim();
  const script = FILL_JS.replace('__DATA__', JSON.stringify(data));
  let all = '';
  // The login form renders after the app boots; wait up to 15 s for a field.
  for (let i = 0; i < 30; i++) {
    const ready = await webContents.executeJavaScript(
      `!![...document.querySelectorAll('input')].find(e => e.offsetParent && !e.readOnly)`, true);
    if (ready) break;
    await new Promise(r => setTimeout(r, 500));
  }
  // Up to three steps (email, password, 2FA code), waiting for each to appear.
  for (let step = 0; step < 3; step++) {
    const filled = await webContents.executeJavaScript(script, true);
    if (filled) all += (all ? ', ' : '') + filled;
    if (filled !== 'email') break;
    for (let i = 0; i < 20; i++) {
      await new Promise(r => setTimeout(r, 500));
      const ready = await webContents.executeJavaScript(
        `!![...document.querySelectorAll('input[type="password"], input[autocomplete="one-time-code"]')].find(e => e.offsetParent)`, true);
      if (ready) break;
    }
  }
  return all;
}

module.exports = { fill, available };
