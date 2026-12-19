// Fixes "can't hear the other side": Fluxer's voice server sends session descriptions
// that recent Chromium rejects, so incoming audio never starts:
//  - the same payload number with different codec parameters in different sections
//    (Opus mono vs stereo, VP9 with and without a start bitrate): "Bundled payload type collision"
//  - the same a=msid line twice inside one section: "Duplicate a=msid lines detected"
// This runs in the page before Fluxer's scripts and cleans each description before
// Chromium sees it: every payload number gets the union of its parameters, and repeated
// msid lines are dropped.
const { webFrame, contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('luxShareAudio', on => ipcRenderer.invoke('lux-share-audio', !!on));
contextBridge.exposeInMainWorld('luxOpen', url => ipcRenderer.invoke('lux-open', String(url)));
// Passkeys: Electron on Linux can't talk to 1Password or any other passkey manager.
// So any passkey button on Fluxer's sign-in screens hands off to the real browser
// (where the passkey manager lives) using Fluxer's own "sign in with your browser" code
// flow, then logs Lux in with the token the browser approves. No secrets are stored.
webFrame.executeJavaScript(`(() => {
  const onAuthPage = () => ['/login', '/register'].some(p => location.pathname === p || location.pathname.startsWith(p + '/'));
  const fluxer = () => {
    let req;
    self.rspackChunkfluxer_app.push([[Symbol('lux')], {}, r => { req = r; }]);
    const find = (needle, method) => {
      for (const id of Object.keys(req.m)) {
        if (!req.m[id].toString().includes(needle)) continue;
        const ex = req(id);
        for (const k of Object.keys(ex)) if (ex[k] && typeof ex[k][method] === 'function') return ex[k];
      }
      return null;
    };
    return { accounts: find('switchToNewAccount', 'switchToNewAccount'), runtime: find('getSnapshotOrNull()', 'getSnapshotOrNull') };
  };
  let active = null;
  const panel = (html) => {
    let el = document.getElementById('lux-passkey');
    if (!el) {
      el = document.createElement('div');
      el.id = 'lux-passkey';
      el.style.cssText = 'position:fixed;inset:0;z-index:2147483647;display:grid;place-items:center;background:rgba(0,0,0,.45);backdrop-filter:blur(14px)';
      document.body.appendChild(el);
    }
    el.innerHTML = '<div style="max-width:420px;padding:28px 32px;border-radius:16px;background:rgba(30,30,36,.85);color:#eee;font:15px/1.5 sans-serif;text-align:center;box-shadow:0 10px 40px rgba(0,0,0,.5)">' + html +
      '<div style="margin-top:18px"><button id="lux-pk-cancel" style="padding:8px 18px;border-radius:8px;border:0;background:#444;color:#eee;cursor:pointer">Cancel</button></div></div>';
    el.querySelector('#lux-pk-cancel').onclick = stop;
  };
  const stop = () => { if (active) clearInterval(active.timer); active = null; document.getElementById('lux-passkey')?.remove(); };
  const post = (path, body) => fetch('/api/v1' + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) })
    .then(r => r.ok ? r.json() : Promise.reject(new Error('Fluxer said ' + r.status)));
  async function start() {
    if (active) return;
    active = { timer: null };
    panel('Starting sign-in&hellip;');
    try {
      const h = await post('/auth/handoff/initiate');
      if (!active) return;
      const url = location.origin + '/login?' + new URLSearchParams({ handoff: '1', code: h.code, api: location.origin });
      window.luxOpen(url);
      panel('<div style="font-size:18px;font-weight:600;margin-bottom:8px">Finish in your browser</div>' +
        'Your browser opened Fluxer. Sign in there with your passkey (1Password or whichever manager you use), then approve this code:' +
        '<div style="margin:14px 0;font:600 22px monospace;letter-spacing:2px">' + h.code + '</div>Lux signs in by itself once you approve.' +
        '<div style="margin-top:14px">Browser didn\\'t open? <a id="lux-pk-link" href="' + url + '" style="color:#ff9a6b;text-decoration:underline;cursor:pointer">Open the sign-in page</a></div>');
      document.getElementById('lux-pk-link').onclick = e => { e.preventDefault(); window.luxOpen(url); };
      active.timer = setInterval(async () => {
        try {
          const st = await post('/auth/handoff/' + encodeURIComponent(h.code) + '/status', { poll_secret: h.poll_secret });
          if (st.status === 'completed' && st.token && st.user_id) {
            clearInterval(active.timer);
            panel('Signing in&hellip;');
            const f = fluxer();
            await f.accounts.switchToNewAccount({ userId: st.user_id, token: st.token, runtimeSnapshot: f.runtime?.getSnapshotOrNull() ?? undefined });
            stop();
          } else if (st.status === 'expired' || st.status === 'denied') {
            clearInterval(active.timer);
            panel('The sign-in code ' + st.status + '. Press the passkey button to try again.');
          }
        } catch (e) { console.log('lux: passkey handoff poll', e && e.message); }
      }, 2000);
    } catch (e) {
      panel('Could not start browser sign-in: ' + (e && e.message));
    }
  }
  // Adding a passkey: the passkey must be made in the browser, where the passkey manager is.
  // It belongs to the account, so it works for Lux sign-ins afterwards.
  function addInBrowser() {
    const url = location.origin + '/channels/@me';
    window.luxOpen(url);
    panel('<div style="font-size:18px;font-weight:600;margin-bottom:8px">Add it in your browser</div>' +
      'Lux can\\'t reach your passkey manager, so Fluxer just opened in your browser. ' +
      'Sign in there if needed, open User Settings &rarr; the passkeys section, and add the passkey. ' +
      'It is saved to your account, so Lux can use it to sign in afterwards.' +
      '<div style="margin-top:14px">Browser didn\\'t open? <a id="lux-pk-link" href="' + url + '" style="color:#ff9a6b;text-decoration:underline;cursor:pointer">' + url + '</a></div>');
    document.getElementById('lux-pk-link').onclick = e => { e.preventDefault(); window.luxOpen(url); };
  }
  // Passkey buttons on the sign-in screens go to the browser instead.
  document.addEventListener('click', e => {
    const b = e.target.closest && e.target.closest('button,a,[role=button]');
    if (!b || !onAuthPage() || !/passkey|security key/i.test(b.textContent || '')) return;
    e.preventDefault(); e.stopImmediatePropagation();
    start();
  }, true);
  // Anything else that asks for a passkey on those screens does the same.
  const c = navigator.credentials;
  if (c) for (const name of ['get', 'create']) {
    const real = c[name].bind(c);
    c[name] = opts => {
      const clicked = navigator.userActivation && navigator.userActivation.isActive;
      if (!opts || !opts.publicKey || opts.mediation === 'conditional' || !clicked) return real(opts);
      if (onAuthPage()) start();
      else if (name === 'create') addInBrowser();
      else return real(opts);
      return Promise.reject(new DOMException('Continuing in the browser', 'NotAllowedError'));
    };
  }
  window.luxPasskeySignIn = start;
})()`);
contextBridge.exposeInMainWorld('luxPlugins', (action, arg) => ipcRenderer.invoke('lux-plugins', action, arg));
// Hotkeys from KDE: press Fluxer's own mute / deafen button.
ipcRenderer.on('lux-hotkey', (e, key) => {
  const re = key === 'mute' ? /microphone/i : /deafen/i;
  const b = [...document.querySelectorAll('[class*="userAreaWrapper___"] button[aria-label]')]
    .find(x => re.test(x.getAttribute('aria-label')));
  if (b) b.click();
});
contextBridge.exposeInMainWorld('luxHoliday', {
  pending: () => ipcRenderer.invoke('lux-holiday-pending'),
  answer: (key, yes) => ipcRenderer.invoke('lux-holiday-answer', String(key), !!yes),
  onAsk: cb => ipcRenderer.on('lux-holiday', (e, h) => cb(h)),
});
contextBridge.exposeInMainWorld('luxHw', {
  fix: () => ipcRenderer.invoke('lux-hw-fix'),
  copy: text => ipcRenderer.invoke('lux-copy', String(text)),
  deps: () => ipcRenderer.invoke('lux-deps'),
  install: () => ipcRenderer.invoke('lux-deps-install'),
  driverPage: () => ipcRenderer.invoke('lux-driver-page'),
  relaunch: () => ipcRenderer.invoke('lux-relaunch'),
});
contextBridge.exposeInMainWorld('luxUpdate', {
  pending: () => ipcRenderer.invoke('lux-update-pending'),
  restart: () => ipcRenderer.invoke('lux-update-restart'),
  onReady: cb => ipcRenderer.on('lux-update', (e, v) => cb(String(v))),
});
contextBridge.exposeInMainWorld('luxThemes', (action, arg) => ipcRenderer.invoke('lux-themes', action, arg));
contextBridge.exposeInMainWorld('luxWindow', {
  frameless: ipcRenderer.sendSync('lux-window', 'frameless'),
  minimize: () => ipcRenderer.sendSync('lux-window', 'minimize'),
  maximize: () => ipcRenderer.sendSync('lux-window', 'maximize'),
  close: () => ipcRenderer.sendSync('lux-window', 'close'),
});

// Runs inside the page (see the bottom of this file): the slim title bar and the
// "Lux Themes" tab in Fluxer's settings.
function luxUi() {
  const whenDom = f => document.documentElement ? f() : document.addEventListener('DOMContentLoaded', f, { once: true });
  // The preload can run before the page has a document; start once it exists.
  if (!document.documentElement || !document.head) {
    document.addEventListener('DOMContentLoaded', luxUi, { once: true });
    return;
  }
  const css = `
  html.lux-frameless { --lux-titlebar: 26px; }
  /* Fluxer sizes itself to the full window (100vh), so shrink each level by the strip's height. */
  html.lux-frameless body { margin-top: var(--lux-titlebar) !important; }
  html.lux-frameless body, html.lux-frameless #root,
  html.lux-frameless [class*="App.module__appContainer___"],
  html.lux-frameless [class*="AppLayout.module__appLayout___"] {
    height: calc(100vh - var(--lux-titlebar)) !important; min-height: 0 !important; max-height: calc(100vh - var(--lux-titlebar)) !important; }
  #lux-titlebar { position: fixed; top: 0; left: 0; right: 0; height: var(--lux-titlebar); z-index: 2147483000;
    display: flex; align-items: center; justify-content: flex-end; -webkit-app-region: drag;
    background: transparent; user-select: none; }
  #lux-titlebar .lux-title { position: absolute; left: 14px; font: 600 11px/1 var(--font-sans, sans-serif);
    letter-spacing: .04em; color: var(--text-tertiary, #888); opacity: 0; transition: opacity .2s; }
  #lux-titlebar:hover .lux-title { opacity: .9; }
  #lux-titlebar button { -webkit-app-region: no-drag; appearance: none; border: 0; background: transparent;
    width: 40px; height: 100%; display: grid; place-items: center; color: var(--text-tertiary, #999);
    opacity: .45; transition: opacity .15s, background .15s, color .15s; cursor: pointer; }
  #lux-titlebar:hover button { opacity: 1; }
  #lux-titlebar button:hover { background: var(--background-modifier-hover, #fff1); color: var(--text-primary, #fff); }
  #lux-titlebar button.lux-close:hover { background: #e5484d; color: #fff; }
  #lux-titlebar svg { width: 10px; height: 10px; }
  .lux-seg { display: inline-flex; gap: 6px; }
  #lux-holiday { position: fixed; inset: 0; z-index: 2147483002; display: grid; place-items: center;
    background: rgba(0,0,0,.35); backdrop-filter: blur(10px); }
  #lux-holiday .card { width: min(380px, 90vw); padding: 26px 28px 18px; border-radius: 16px; text-align: center;
    background: color-mix(in srgb, var(--background-primary, #1e1e24) 88%, transparent); color: var(--text-primary, #eee);
    border: 1px solid rgba(255,255,255,.08); box-shadow: 0 16px 48px rgba(0,0,0,.5); font-size: 14px; line-height: 1.5; }
  #lux-holiday .sym { font-size: 40px; line-height: 1; margin-bottom: 10px; }
  #lux-holiday .t { font-size: 19px; font-weight: 700; margin-bottom: 6px; }
  #lux-holiday .d { color: var(--text-secondary, #bbb); }
  #lux-holiday .b { display: flex; gap: 10px; justify-content: center; margin-top: 18px; }
  #lux-holiday .f { margin-top: 14px; font-size: 11px; color: var(--text-tertiary, #888); }
  #lux-update { position: fixed; top: 2px; right: 128px; z-index: 2147483001; width: 22px; height: 22px;
    border: 0; border-radius: 50%; padding: 0; display: grid; place-items: center; cursor: pointer;
    background: #3ba55c; color: #fff; box-shadow: 0 0 0 0 rgba(59,165,92,.6); animation: lux-pulse 2.4s ease-out 3;
    -webkit-app-region: no-drag; }
  html:not(.lux-frameless) #lux-update { top: 10px; right: 14px; width: 30px; height: 30px; }
  #lux-update:hover { filter: brightness(1.15); }
  #lux-update svg { width: 13px; height: 13px; }
  @keyframes lux-pulse { to { box-shadow: 0 0 0 10px rgba(59,165,92,0); } }

  [id^="lux-item-"].lux-on { background: var(--background-modifier-selected); color: var(--text-primary); }
  #lux-themes-panel { position: absolute; inset: 0; z-index: 50; overflow-y: auto; padding: 32px 40px 60px;
    background: var(--background-primary); backdrop-filter: blur(30px) saturate(1.1);
    color: var(--text-primary); font-family: var(--font-sans, sans-serif); }
  #lux-themes-panel h1 { font-size: 20px; font-weight: 700; margin: 0 0 4px; }
  #lux-themes-panel h2 { font-size: 12px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase;
    color: var(--text-tertiary); margin: 28px 0 10px; }
  #lux-themes-panel .lux-sub { color: var(--text-primary-muted, var(--text-tertiary)); font-size: 14px; margin: 0; }
  .lux-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 12px; }
  .lux-card { border: 1px solid var(--border-color, #ffffff1a); border-radius: 12px; padding: 14px 16px;
    background: var(--background-secondary-alt, #0003); display: flex; flex-direction: column; gap: 6px;
    transition: border-color .15s, box-shadow .15s; }
  .lux-card.on { border-color: var(--brand-primary); box-shadow: 0 0 0 1px var(--brand-primary) inset; }
  .lux-card .top { display: flex; align-items: center; gap: 8px; }
  .lux-card .name { font-weight: 700; font-size: 15px; flex: 1; }
  .lux-card .order { font-size: 11px; font-weight: 700; padding: 2px 7px; border-radius: 99px;
    background: var(--brand-primary); color: var(--text-on-brand-primary, #000); }
  .lux-card .desc { font-size: 13px; color: var(--text-primary-muted, var(--text-tertiary)); }
  .lux-card .meta { font-size: 11px; color: var(--text-tertiary); }
  .lux-switch { position: relative; width: 40px; height: 24px; border-radius: 99px; border: 0; cursor: pointer;
    background: var(--background-modifier-accent, #555); transition: background .15s; flex: none; }
  .lux-switch::after { content: ""; position: absolute; top: 3px; left: 3px; width: 18px; height: 18px;
    border-radius: 50%; background: #fff; transition: transform .15s; }
  .lux-switch.on { background: var(--brand-primary); }
  .lux-switch.on::after { transform: translateX(16px); }
  .lux-row { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
  .lux-row .grow { flex: 1; min-width: 200px; }
  .lux-btn { border: 0; border-radius: 8px; padding: 8px 14px; font-weight: 600; font-size: 13px; cursor: pointer;
    background: var(--background-modifier-accent, #444); color: var(--text-primary); }
  .lux-btn.primary { background: var(--brand-primary); color: var(--text-on-brand-primary, #000); }
  .lux-btn:hover { filter: brightness(1.12); }
  .lux-slider { display: flex; align-items: center; gap: 10px; font-size: 12px; color: var(--text-tertiary); }
  .lux-slider input { flex: 1; accent-color: var(--brand-primary); }
  .lux-slider span { width: 36px; text-align: right; color: var(--text-primary); }
  .lux-plug { margin-bottom: 14px; }
  .lux-vol { width: 58px; margin-left: 8px; padding: 2px 4px; border-radius: 6px; font: inherit; font-size: 12px; text-align: right;
    background: var(--background-tertiary, #0004); color: var(--text-primary); border: 1px solid var(--border-color, #fff2); color-scheme: dark; }
  .lux-time, .lux-text { background: var(--background-tertiary, #0004); color: var(--text-primary); border: 1px solid var(--border-color, #fff2);
    border-radius: 6px; padding: 4px 8px; font: inherit; font-size: 13px; color-scheme: dark; }
  .lux-text { width: 240px; }
  .lux-tr-btn { position: absolute; right: 120px; top: -10px; z-index: 5; opacity: 0; pointer-events: none;
    border: 1px solid var(--border-color, #fff2); border-radius: 6px; padding: 2px 8px; font-size: 12px; cursor: pointer;
    background: var(--background-header-primary, #222); color: var(--text-primary); transition: opacity .12s; }
  [role="article"]:hover > .lux-tr-btn { opacity: 1; pointer-events: auto; }
  .lux-tr { margin-top: 4px; padding: 6px 10px; border-left: 3px solid var(--brand-primary); border-radius: 4px;
    background: var(--brand-tint, #fff1); color: var(--text-chat, inherit); font-size: .95em; white-space: pre-wrap; }
  .lux-tr[data-from]::before { content: attr(data-from); display: block; font-size: 10px; font-weight: 700;
    letter-spacing: .05em; color: var(--text-tertiary); margin-bottom: 2px; }
  .lux-note { font-size: 12px; color: var(--brand-primary-light, var(--brand-primary)); }`;
  const style = document.createElement('style');
  style.id = 'lux-ui-style';
  style.textContent = css;
  document.head.appendChild(style);

  const esc = t => String(t ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const icons = {
    minimize: '<svg viewBox="0 0 10 10"><path d="M1 5h8" stroke="currentColor" stroke-width="1.2"/></svg>',
    maximize: '<svg viewBox="0 0 10 10"><rect x="1.5" y="1.5" width="7" height="7" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.2"/></svg>',
    close: '<svg viewBox="0 0 10 10"><path d="M1.5 1.5l7 7M8.5 1.5l-7 7" stroke="currentColor" stroke-width="1.2"/></svg>',
  };

  // Slim title bar: an invisible strip you can drag, with controls that fade in on hover.
  function titlebar() {
    if (!window.luxWindow || !window.luxWindow.frameless || document.getElementById('lux-titlebar')) return;
    document.documentElement.classList.add('lux-frameless');
    const bar = document.createElement('div');
    bar.id = 'lux-titlebar';
    bar.innerHTML = '<span class="lux-title">' + esc(document.title.replace(/^\(\d+\)\s*/, '')) + '</span>'
      + ['minimize', 'maximize', 'close'].map(a => `<button class="lux-${a}" title="${a[0].toUpperCase() + a.slice(1)}">${icons[a]}</button>`).join('');
    for (const a of ['minimize', 'maximize', 'close']) bar.querySelector('.lux-' + a).onclick = () => window.luxWindow[a]();
    bar.ondblclick = e => { if (e.target === bar) window.luxWindow.maximize(); };
    // Outside <body>: Fluxer makes everything in <body> unclickable while a dialog
    // (like Settings) is open, and the strip has to stay draggable then too.
    document.documentElement.appendChild(bar);
    new MutationObserver(() => { if (bar.inert) bar.inert = false; })
      .observe(bar, { attributes: true, attributeFilter: ['inert'] });
  }

  // A holiday season started: ask once whether to wear its theme.
  const SYMBOL = { christmas: '⭐', 'good-friday': '✝️',
    easter: '🌅', ascension: '☁️', pentecost: '🕊️', 'st-patrick': '☘️', reformation: '🌹', halloween: '🎃' };
  function askHoliday(h) {
    if (!h || document.getElementById('lux-holiday')) return;
    const el = document.createElement('div');
    el.id = 'lux-holiday';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', h.name + ' theme');
    el.innerHTML = `<div class="card">
      <div class="sym" aria-hidden="true">${SYMBOL[h.id] || '✝️'}</div>
      <div class="t">It's ${h.name}</div>
      <div class="d">Switch to the ${h.name} theme until ${h.until}? Your own theme comes back afterwards.</div>
      <div class="b"><button class="lux-btn" data-no>Keep my theme</button>
        <button class="lux-btn primary" data-yes>Use ${h.name}</button></div>
      <div class="f">Change this any time in Settings → Lux Themes → Holidays.</div></div>`;
    el.onclick = e => {
      const yes = e.target.closest('[data-yes]'), no = e.target.closest('[data-no]');
      if (!yes && !no) return;
      window.luxHoliday.answer(h.key, !!yes);
      el.remove();
    };
    document.documentElement.appendChild(el);
    el.querySelector('[data-yes]').focus();
  }
  window.luxHoliday.onAsk(askHoliday);
  setTimeout(() => window.luxHoliday.pending().then(askHoliday), 4000);

  // Update downloaded: a green circle arrow at the top restarts Lux into the new version.
  function updateButton(version) {
    if (!version || document.getElementById('lux-update')) return;
    const b = document.createElement('button');
    b.id = 'lux-update';
    b.title = `Update to Lux ${version}: Lux closes completely (you leave any call), installs the update and opens again`;
    b.innerHTML = '<svg viewBox="0 0 16 16"><path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M14 1.5v4h-4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    b.onclick = () => { b.disabled = true; b.style.opacity = '.5'; window.luxUpdate.restart(); };
    document.documentElement.appendChild(b);
    new MutationObserver(() => { if (b.inert) b.inert = false; }).observe(b, { attributes: true, attributeFilter: ['inert'] });
  }
  window.luxUpdate.onReady(updateButton);
  window.luxUpdate.pending().then(updateButton);

  // Lux's own pages inside Fluxer's settings, in sidebar order.
  const pages = {
    themes: { label: 'Lux Themes', draw: drawThemes, load: async () => { state = await window.luxThemes('list'); } },
    plugins: { label: 'Lux Plugins', draw: drawPlugins, load: async () => { plug = await window.luxPlugins('get'); } },
  };
  let open = null;   // id of the Lux page on screen
  let state = null;  // themes, from the main process
  let plug = null;   // plugin settings, from the main process
  window.luxPlugins('get').then(p => { plug = p; });

  function card() { return document.querySelector('[class*="desktopContentCard___"]'); }

  function render(panel) { if (open) pages[open].draw(panel); }

  const ORDER = ['christmas', 'st-patrick', 'good-friday', 'easter', 'ascension', 'pentecost', 'reformation'].map(n => `builtin:${n}.css`);
  function drawThemes(panel) {
    if (!state) { panel.innerHTML = '<p class="lux-sub">Loading…</p>'; return; }
    const card = t => `
        <div class="lux-card ${t.position ? 'on' : ''}">
          <div class="top"><span class="name">${esc(t.name)}</span>
            ${t.position ? `<span class="order">#${t.position}</span>` : ''}
            <button class="lux-switch ${t.position ? 'on' : ''}" data-theme="${esc(t.id)}" aria-label="Toggle ${esc(t.name)}"></button></div>
          <div class="desc">${esc(t.description)}</div>
          ${t.slider === 'opacity' && t.position ? `<label class="lux-slider">Solid
            <input type="range" min="30" max="100" step="1" value="${Math.round(state.opacity * 100)}" data-opacity>
            <span>${Math.round(state.opacity * 100)}%</span></label>` : ''}
          <div class="meta">${esc(t.credit || ('by ' + t.author))}${t.license ? ' · ' + esc(t.license) : ''}${t.source === 'user' ? ' · your file' : ''}</div>
        </div>`;
    const tb = state.hideTitleBar !== state.titleBarNow;
    panel.innerHTML = `
      <h1>Lux Themes</h1>
      <p class="lux-sub">Switch on as many as you like: they stack in the order you turn them on (#1 at the bottom).
      Quick CSS always goes on top.</p>
      <h2>Themes</h2>
      <div class="lux-grid">${state.themes.filter(t => t.group !== 'church').map(card).join('')}</div>
      <h2>Church year</h2>
      <p class="lux-sub" style="font-size:13px">The classic Reformed feast days (Christmas, Good Friday, Easter, Ascension, Pentecost) with Reformation Day and St. Patrick, in calendar order. Each has a symbol you can drag and click.</p>
      <div class="lux-grid">${state.themes.filter(t => t.group === 'church').sort((a, b) => ORDER.indexOf(a.id) - ORDER.indexOf(b.id)).map(card).join('')}</div>
      <h2>Holidays</h2>
      <div class="lux-row"><span class="grow"><b>Holiday themes</b><br>
        <span class="lux-sub" style="font-size:12px">Every church-year theme above, plus Halloween. When one starts, Lux can ask you, switch by itself, or leave your theme alone. Your own theme comes back when it ends.</span></span>
        <span class="lux-seg">${[['ask', 'Ask me'], ['auto', 'Switch'], ['off', 'Off']].map(([v, l]) =>
          `<button class="lux-btn ${state.holidayMode === v ? 'primary' : ''}" data-holiday="${v}">${l}</button>`).join('')}</span></div>
      <h2>Wallpaper</h2>
      <div class="lux-row"><span class="grow">${state.wallpaper === 'builtin:golden-island.jpg' ? 'Golden island (built-in)' : state.wallpaper ? esc(state.wallpaper) : 'None'}
        <br><span class="lux-sub" style="font-size:12px">Shown behind every theme, clearest in Clear Water and Hoarfrost.</span></span>
        <button class="lux-btn" data-act="wallpaper">Choose image…</button>
        ${state.wallpaper ? '<button class="lux-btn" data-act="no-wallpaper">Remove</button>' : ''}</div>
      <h2>Window</h2>
      <div class="lux-row"><span class="grow"><b>Hide title bar</b><br>
        <span class="lux-sub" style="font-size:12px">Removes KDE's title bar for a cleaner look. Drag the window from the thin strip at the top; the buttons appear when you hover there.</span></span>
        <button class="lux-switch ${state.hideTitleBar ? 'on' : ''}" data-act="titlebar" aria-label="Hide title bar"></button></div>
      ${tb ? '<div class="lux-row" style="margin-top:10px"><span class="lux-note grow">Restart to apply. You\'ll leave any voice call.</span><button class="lux-btn primary" data-act="restart">Restart now</button></div>' : ''}
      <h2>Your own</h2>
      <div class="lux-row"><span class="grow lux-sub" style="font-size:13px">Drop .css files in the themes folder and they show up here. Quick CSS is for small tweaks.</span>
        <button class="lux-btn" data-act="folder">Open themes folder</button>
        <button class="lux-btn" data-act="quickcss">Edit Quick CSS</button></div>`;
    panel.oninput = e => {
      if (!('opacity' in e.target.dataset)) return;
      const v = e.target.value / 100;
      document.documentElement.style.setProperty('--lux-opacity', v);
      e.target.nextElementSibling.textContent = e.target.value + '%';
    };
    panel.onchange = async e => {
      if ('opacity' in e.target.dataset) state = await window.luxThemes('opacity', e.target.value / 100) || state;
    };
    panel.onclick = async e => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.theme) state = await window.luxThemes('toggle', { id: b.dataset.theme, on: !b.classList.contains('on') });
      else if (b.dataset.holiday) state = await window.luxThemes('holiday-mode', b.dataset.holiday) || state;
      else if (b.dataset.act === 'titlebar') state = await window.luxThemes('titlebar', !b.classList.contains('on'));
      else if (b.dataset.act) { const r = await window.luxThemes(b.dataset.act); if (r) state = r; }
      render(panel);
    };
  }

  // Diagnostics: check → show the full report → the user decides to send it.
  let diagText = '';
  async function diagClick(b, panel) {
    const box = panel.querySelector('#lux-diag');
    if (b.dataset.act === 'diag') {
      b.disabled = true; b.textContent = 'Checking… say something now (mic and camera test, 3 s)';
      const page = window.__luxDiag ? await window.__luxDiag().catch(err => ['page check failed: ' + err.message]) : [];
      const comment = (box.querySelector('textarea') || {}).value || '';
      diagText = await window.luxPlugins('diag', { page, comment }) || 'Could not build the report.';
      b.disabled = false; b.textContent = 'Check again';
      panel.querySelector('[data-act="diag"]').textContent = 'Check again';
      box.innerHTML = `<textarea class="lux-time" rows="2" placeholder="Optional: what went wrong? (e.g. my friend can't hear me)" style="width:100%;box-sizing:border-box;margin:8px 0;resize:vertical">${esc(comment)}</textarea>
        ${/^WARNING: .*/m.test(diagText) ? `<div style="margin:0 0 8px;padding:10px 12px;border-radius:10px;background:rgba(240,170,40,.18);border:1px solid rgba(240,170,40,.5);font-size:13px">⚠️ ${esc(/^WARNING: (.*)/m.exec(diagText)[1])}</div>` : ''}
        <pre style="max-height:260px;overflow:auto;white-space:pre-wrap;font-size:11.5px;padding:10px;border-radius:10px;background:rgba(0,0,0,.3);margin:0">${esc(diagText)}</pre>
        <div style="display:flex;gap:8px;margin-top:8px;align-items:center"><button class="lux-btn primary" data-act="diag-send">Send to the developer</button><span class="lux-sub" style="font-size:12px">Edit your note, then press Check again to include it.</span></div>`;
    } else if (b.dataset.act === 'diag-send') {
      b.disabled = true; b.textContent = 'Sending…';
      const ok = await window.luxPlugins('diag-send', diagText);
      b.textContent = ok ? 'Sent. Thank you!' : 'Could not send (offline?)';
      if (!ok) b.disabled = false;
    }
  }

  function drawPlugins(panel) {
    if (!plug) { panel.innerHTML = '<p class="lux-sub">Loading…</p>'; return; }
    const f = plug.focus;
    const sw = (key, on, label) => `<button class="lux-switch ${on ? 'on' : ''}" data-plug="${key}" aria-label="${label}"></button>`;
    const row = (title, desc, control) => `<div class="lux-row lux-plug"><span class="grow"><b>${title}</b><br>
        <span class="lux-sub" style="font-size:12px">${desc}</span></span>${control}</div>`;
    panel.innerHTML = `
      <h1>Lux Plugins</h1>
      <p class="lux-sub">Extras Lux adds to Fluxer. Changes apply right away.</p>
      <div class="lux-diag-main" style="display:flex;align-items:center;gap:14px;padding:14px 16px;margin:6px 0 18px;border-radius:14px;background:color-mix(in srgb, var(--brand-primary, #ff6a2b) 14%, transparent)">
        <div style="flex:1"><div style="font-weight:700;font-size:15px">Something not working?</div>
          <div class="lux-sub" style="font-size:12.5px;margin:2px 0 0">Voice, screen share or errors: Lux checks this PC and sends an anonymous report to the developer. You see every line first.</div></div>
        <button class="lux-btn primary" data-act="diag" style="padding:9px 16px;font-weight:700">Send diagnostics</button>
      </div>
      <div id="lux-diag"></div>
      <h2>Error reports</h2>
      ${row('Send error reports automatically', 'When Lux crashes or hits a bug, an anonymous report (no names, messages, links or accounts) goes to the developer so it can be fixed. At most a few a day.', sw('autoReports', plug.autoReports, 'Error reports'))}
      <h2>Silent typing</h2>
      ${row('Hide that I\'m typing', 'Friends won\'t see "… is typing" under your name. You still see when they type.', sw('silentTyping', plug.silentTyping, 'Silent typing'))}
      <h2>Translate</h2>
      ${row('Translate button', 'Hover a message and click Translate to read it in English. Uses Google Translate; only the message you click is sent.', sw('translate', plug.translate, 'Translate'))}
      <h2>Exact volume</h2>
      ${row('Type a volume', 'Adds a % box next to volume sliders, e.g. when you right-click someone in a call. Type 0 to 200 and press Enter.', sw('volumeBox', plug.volumeBox, 'Exact volume'))}
      <h2>Follow system audio</h2>
      ${row('Use the system mic and speakers', 'Calls switch to earbuds or a headset as soon as they connect, without rejoining. Turn off to use the device picked in Voice & Video.', sw('followDevice', plug.followDevice, 'Follow system audio'))}
      <h2>Screen share</h2>
      ${row('Lighter screen share', "Shares are tuned for screen text and capped at 1080p 30 fps. If this PC can't encode video on its graphics chip, the share drops to 720p 15 fps with a light codec so the processor and your call sound stay smooth.", sw('lightShare', plug.lightShare, 'Lighter screen share'))}
      <h2>Blur media</h2>
      ${row('Blur button on pictures and videos', 'Point at a picture or video and click the eye to blur it. It stays blurred, even after a restart; click again to unblur.', sw('blurMedia', plug.blurMedia, 'Blur media'))}
      <h2>Clean links</h2>
      ${row('Strip tracking from links', 'Links you send lose their tracking junk (utm_, fbclid, ?si=, ?s=20 and the like), like the ClearURLs extension.', sw('cleanLinks', plug.cleanLinks, 'Clean links'))}
      <h2>X</h2>
      ${row('Better X links', 'X and Twitter post links you send get a full preview (text, pictures, video) for everyone, through fixupx.com. Clicking still opens the post on X.', sw('xLinks', plug.xLinks, 'Better X links'))}
      ${row('Hide Bluesky', 'Removes Bluesky from profiles and the Connections settings.', sw('hideBluesky', plug.hideBluesky, 'Hide Bluesky'))}
      <h2>Focus mode</h2>
      ${row('Focus now', 'Stops Lux\'s pop-up notifications until you switch it off. Your status stays the same.', sw('focus.now', f.now, 'Focus now'))}
      ${row('Quiet hours', `Same, every day from <input type="time" class="lux-time" data-time="from" value="${esc(f.from)}"> to <input type="time" class="lux-time" data-time="to" value="${esc(f.to)}">`, sw('focus.scheduled', f.scheduled, 'Quiet hours'))}
      ${row('Still notify me for', 'Names that get through while Focus is on, separated by commas.',
        `<input class="lux-text" data-allow placeholder="e.g. a friend's name" value="${esc(f.allow.join(', '))}">`)}
      <h2>Hotkeys</h2>
      <p class="lux-sub" style="font-size:13px">Mute and deafen work even when Lux is in the background.
      In KDE System Settings → Keyboard → Shortcuts, click <b>Add New → Application</b>, pick <b>Lux</b>,
      then give <b>Toggle mute</b> and <b>Toggle deafen</b> a key.</p>`;
    const save = async () => { plug = await window.luxPlugins('set', plug) || plug; };
    panel.onclick = async e => {
      const d = e.target.closest('button[data-act^="diag"]');
      if (d) return diagClick(d, panel);
      const b = e.target.closest('button[data-plug]');
      if (!b) return;
      const [a, k] = b.dataset.plug.split('.');
      if (k) plug.focus[k] = !plug.focus[k]; else plug[a] = !plug[a];
      await save();
      render(panel);
    };
    panel.oninput = null;
    panel.onchange = async e => {
      if (e.target.dataset.time) plug.focus[e.target.dataset.time] = e.target.value;
      else if ('allow' in e.target.dataset) plug.focus.allow = e.target.value.split(',').map(s => s.trim()).filter(Boolean);
      else return;
      await save();
    };
  }

  async function show(id) {
    hide();
    open = id;
    document.getElementById('lux-item-' + id)?.classList.add('lux-on');
    place();
    await pages[id].load();
    const panel = document.getElementById('lux-themes-panel');
    if (panel && open === id) render(panel);
  }

  function hide() {
    open = null;
    document.querySelectorAll('[id^="lux-item-"]').forEach(e => e.classList.remove('lux-on'));
    document.getElementById('lux-themes-panel')?.remove();
  }

  function place() {
    const c = card();
    if (!c) { open = null; return; }
    if (document.getElementById('lux-themes-panel')) return;
    if (getComputedStyle(c).position === 'static') c.style.position = 'relative';
    const panel = document.createElement('div');
    panel.id = 'lux-themes-panel';
    c.appendChild(panel);
    render(panel);
  }

  // Adds Lux's entries right under Fluxer's own "Themes" entry whenever Settings opens.
  function addTab() {
    if (document.getElementById('lux-item-themes')) return;
    const items = [...document.querySelectorAll('[class*="sidebarItem___"]')];
    const anchor = items.find(e => e.textContent.trim() === 'Themes') || items.find(e => /appearance/i.test(e.textContent));
    if (!anchor) { if (open) hide(); return; }
    let prev = anchor;
    for (const [id, page] of Object.entries(pages)) {
      const item = anchor.cloneNode(true);
      item.id = 'lux-item-' + id;
      for (const c of [...item.classList]) if (/selected|active/i.test(c)) item.classList.remove(c);
      item.removeAttribute('aria-current');
      item.setAttribute('aria-selected', 'false');
      const walker = document.createTreeWalker(item, NodeFilter.SHOW_TEXT);
      let n, first = true;
      while ((n = walker.nextNode())) if (n.textContent.trim()) { n.textContent = first ? page.label : ''; first = false; }
      item.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); show(id); });
      prev.after(item);
      prev = item;
    }
    // Any other settings entry closes the Lux page.
    anchor.parentElement.parentElement.addEventListener('click', e => {
      const it = e.target.closest('[class*="sidebarItem___"]');
      if (it && !it.id.startsWith('lux-item-')) hide();
    }, true);
  }

  // Translate: a small button on the message under the mouse.
  document.addEventListener('mouseover', e => {
    if (!plug || !plug.translate) return;
    const art = e.target.closest && e.target.closest('[role="article"]');
    if (!art || art.querySelector('.lux-tr-btn')) return;
    const content = art.querySelector('[class*="Message.module__messageContent___"]');
    if (!content || !content.innerText.trim()) return;
    const btn = document.createElement('button');
    btn.className = 'lux-tr-btn';
    btn.textContent = 'Translate';
    btn.onclick = async ev => {
      ev.stopPropagation();
      const old = art.querySelector('.lux-tr');
      if (old) { old.remove(); btn.textContent = 'Translate'; return; }
      btn.textContent = 'Translating…';
      const r = await window.luxPlugins('translate', content.innerText);
      const out = document.createElement('div');
      out.className = 'lux-tr';
      out.textContent = r ? r.text : 'Translation failed.';
      if (r && r.from) out.dataset.from = r.from.toUpperCase() + ' → EN';
      content.after(out);
      btn.textContent = 'Hide translation';
    };
    art.appendChild(btn);
  }, true);

  // Exact volume: a number box beside every volume slider (Fluxer's go 0-200%).
  const setRange = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  function addVolumeBoxes() {
    const on = plug && plug.volumeBox;
    document.querySelectorAll('.lux-vol').forEach(b => { if (!on) b.remove(); });
    if (!on) return;
    for (const r of document.querySelectorAll('input[type="range"]')) {
      // Fluxer's per-person sliders go to 200%; on some systems they stop at 100%, so also
      // take any slider that says it is a volume.
      const isVol = Number(r.max) >= 150 || /volume|loudness/i.test((r.getAttribute('aria-label') || '') + ' ' + (r.closest('[role=menu],[role=dialog],label,div')?.textContent || '').slice(0, 200));
      if (Number(r.max) < 100 || !isVol || r.nextElementSibling?.classList.contains('lux-vol')) continue;
      const box = document.createElement('input');
      box.className = 'lux-vol';
      box.type = 'number'; box.min = r.min; box.max = r.max; box.step = 1;
      box.value = Math.round(r.value);
      box.title = 'Type a volume (%) and press Enter';
      const apply = () => {
        const v = Math.min(Number(r.max), Math.max(Number(r.min), Math.round(Number(box.value) || 0)));
        box.value = v;
        setRange.call(r, v);
        r.dispatchEvent(new Event('input', { bubbles: true }));
        r.dispatchEvent(new Event('change', { bubbles: true }));
      };
      // Keep the menu from closing or eating keys while typing.
      for (const ev of ['keydown', 'pointerdown', 'mousedown', 'click']) box.addEventListener(ev, e => e.stopPropagation());
      box.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); apply(); } });
      box.addEventListener('change', apply);
      // Scroll wheel over the slider or the box: 1% per notch, 10% with Shift.
      const wheel = e => {
        e.preventDefault(); e.stopPropagation();
        const step = (e.shiftKey ? 10 : 1) * (e.deltaY < 0 || e.deltaX < 0 ? 1 : -1);
        box.value = Math.round(Number(r.value)) + step;
        apply();
      };
      box.luxWheel = wheel;
      r.addEventListener('input', () => { if (document.activeElement !== box) box.value = Math.round(r.value); });
      r.after(box);
    }
    // Fluxer can move a slider without an input event (dragging, other device, reset):
    // keep every box in step with its slider while any box is on screen.
    if (!volTick && document.querySelector('.lux-vol')) volTick = setInterval(() => {
      const boxes = document.querySelectorAll('.lux-vol');
      if (!boxes.length) { clearInterval(volTick); volTick = 0; return; }
      for (const b of boxes) {
        const r = b.previousElementSibling;
        if (r && document.activeElement !== b && b.value !== String(Math.round(r.value))) b.value = Math.round(r.value);
      }
    }, 100);
  }
  let volTick = 0;
  // Fluxer draws its own bar on top of the real slider, so the wheel lands on Fluxer's
  // elements, not on the slider. Catch the wheel for the whole page first and check whether
  // the pointer is over a volume bar (the slider's row, up to 3 levels out) or its box.
  const overBar = (r, e) => {
    for (let el = r, i = 0; el && i < 4; el = el.parentElement, i++) {
      const b = el.getBoundingClientRect();
      if (b.width && b.height && b.height < 80 &&
          e.clientX >= b.left - 4 && e.clientX <= b.right + 4 && e.clientY >= b.top - 6 && e.clientY <= b.bottom + 6) return true;
    }
    return false;
  };
  window.addEventListener('wheel', e => {
    for (const box of document.querySelectorAll('.lux-vol')) {
      const r = box.previousElementSibling;
      if (r && box.luxWheel && (box.contains(e.target) || overBar(r, e))) { box.luxWheel(e); return; }
    }
  }, { capture: true, passive: false });
  let volQueued = false;
  const volObs = new MutationObserver(() => {
    if (volQueued) return;
    volQueued = true;
    requestAnimationFrame(() => { volQueued = false; addVolumeBoxes(); });
  });
  whenDom(() => volObs.observe(document.documentElement, { childList: true, subtree: true }));

  // Follow system audio: open the system default mic/speakers instead of a fixed
  // device; the default follows newly connected earbuds mid-call on its own.
  const follow = () => !plug || plug.followDevice !== false;
  const realGUM = MediaDevices.prototype.getUserMedia;
  MediaDevices.prototype.getUserMedia = function (c) {
    if (c && c.audio && typeof c.audio === 'object') {
      const audio = { ...c.audio };
      if (audio.luxKeep) delete audio.luxKeep;   // screen-share audio keeps its own device
      else if (follow()) delete audio.deviceId;
      c = { ...c, audio };
    }
    return realGUM.call(this, c);
  };
  for (const proto of [HTMLMediaElement.prototype, window.AudioContext && AudioContext.prototype]) {
    if (!proto || !proto.setSinkId) continue;
    const realSink = proto.setSinkId;
    proto.setSinkId = function (id) { return realSink.call(this, follow() ? '' : id); };
  }

  // Focus mode: swallow pop-up notifications during focus, except from allowed names.
  const RealNotification = window.Notification;
  const mins = s => { const [h, m] = String(s).split(':').map(Number); return h * 60 + m; };
  function focusing() {
    const f = plug && plug.focus;
    if (!f) return false;
    if (f.now) return true;
    if (!f.scheduled) return false;
    const d = new Date(), t = d.getHours() * 60 + d.getMinutes(), a = mins(f.from), b = mins(f.to);
    return a <= b ? t >= a && t < b : t >= a || t < b;
  }
  if (RealNotification) {
    window.Notification = class extends RealNotification {
      constructor(title, opts = {}) {
        const text = `${title} ${opts.body || ''}`.toLowerCase();
        if (focusing() && !plug.focus.allow.some(n => text.includes(n.toLowerCase()))) {
          const dummy = new EventTarget();
          dummy.close = () => {};
          return dummy;
        }
        super(title, opts);
      }
    };
  }

  let queued = false;
  const uiObs = new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      if (document.body) titlebar();
      addTab();
      if (open && !document.getElementById('lux-themes-panel')) place();
    });
  });
  whenDom(() => uiObs.observe(document.documentElement, { childList: true, subtree: true }));
}


// Lighter screen share, on every PC. Every share is marked as screen content (sharp text; under
// load WebRTC drops frames, not sharpness) and capped at 1080p30 / 4 Mbps. If this PC can't encode
// video on its graphics chip, the processor does it: then the share is 720p at 15 fps, 1.5 Mbps,
// and uses VP8 or H.264, which cost the processor far less than VP9 or AV1.
webFrame.executeJavaScript('(' + (() => {
  const light = window.__luxLight = new WeakMap();   // track -> { soft }
  window.luxLightShare = async stream => {
    try {
      const plug = await window.luxPlugins('get');
      if (!plug || plug.lightShare === false) return;
      const video = stream.getVideoTracks()[0];
      if (!video) return;
      const enc = await (window.luxHwEncode || Promise.resolve({})).catch(() => ({}));
      const soft = !Object.values(enc).some(Boolean);
      console.warn('lux-share: hardware encode', !soft);
      light.set(video, { soft });
      try { video.contentHint = 'detail'; } catch {}
      await video.applyConstraints(soft ? { width: { max: 1280 }, height: { max: 720 }, frameRate: { max: 15 } }
        : { width: { max: 1920 }, height: { max: 1080 }, frameRate: { max: 30 } });
    } catch (e) { console.warn('lux-share: light share failed', e && e.message); }
  };
  const CHEAP = ['video/VP8', 'video/H264'];
  const cheapFirst = codecs => [...codecs].sort((a, b) => {
    const r = c => { const i = CHEAP.indexOf(c.mimeType); return i < 0 ? 9 : i; };
    return r(a) - r(b);
  });
  const VP8_MODES = new Set(['L1T1', 'L1T2', 'L1T3']);
  const fitEncodings = (encs, soft) => (encs || []).map(e => {
    const o = { ...e };
    const cap = soft ? 1500000 : 4000000;
    o.maxBitrate = Math.min(o.maxBitrate || cap, cap);
    o.maxFramerate = Math.min(o.maxFramerate || 99, soft ? 15 : 30);
    if (soft && o.scalabilityMode && !VP8_MODES.has(o.scalabilityMode)) o.scalabilityMode = 'L1T3';
    return o;
  });
  const prefer = t => {
    const info = t && t.sender && light.get(t.sender.track);
    if (!info || !info.soft || !RTCRtpSender.getCapabilities) return;
    try { origPrefs.call(t, cheapFirst(RTCRtpSender.getCapabilities('video').codecs)); } catch (e) { console.warn('lux-share: codec order', e && e.message); }
  };
  const T = RTCRtpTransceiver.prototype, origPrefs = T.setCodecPreferences;
  T.setCodecPreferences = function (codecs) {
    const info = this.sender && light.get(this.sender.track);
    return origPrefs.call(this, info && info.soft ? cheapFirst(codecs) : codecs);
  };
  const P = RTCPeerConnection.prototype, origAdd = P.addTransceiver;
  P.addTransceiver = function (trackOrKind, init) {
    const info = typeof trackOrKind === 'object' && light.get(trackOrKind);
    if (info && init && init.sendEncodings) init = { ...init, sendEncodings: fitEncodings(init.sendEncodings, info.soft) };
    const t = origAdd.call(this, trackOrKind, init);
    if (info) prefer(t);
    return t;
  };
  const origAddTrack = P.addTrack;
  P.addTrack = function (track, ...rest) {
    const sender = origAddTrack.call(this, track, ...rest);
    if (light.has(track)) prefer(this.getTransceivers().find(t => t.sender === sender));
    return sender;
  };
  const S = RTCRtpSender.prototype, origSet = S.setParameters, origReplace = S.replaceTrack;
  S.setParameters = function (params, ...rest) {
    const info = light.get(this.track);
    if (info && params && params.encodings) {
      params.encodings = fitEncodings(params.encodings, info.soft);
      if (info.soft) params.degradationPreference = 'maintain-resolution';
    }
    return origSet.call(this, params, ...rest);
  };
  S.replaceTrack = function (track) {
    return origReplace.call(this, track).then(r => {
      if (track && light.has(track)) {
        const pcT = [...(window.__luxPcs || [])].flatMap(pc => pc.getTransceivers()).find(t => t.sender === this);
        if (pcT) prefer(pcT);
        try { const p = this.getParameters(); if (p.encodings && p.encodings.length) this.setParameters(p).catch(() => {}); } catch {}
      }
      return r;
    });
  };
}).toString() + ')()');

// Windows: the same lighter share (Linux does this inside its own share wrapper below).
if (process.platform === 'win32') webFrame.executeJavaScript(`(() => {
  const md = MediaDevices.prototype, orig = md.getDisplayMedia;
  md.getDisplayMedia = async function (...a) { const s = await orig.apply(this, a); await window.luxLightShare(s); return s; };
})()`);

// Fluxer warns when a share is encoded or played in software (slow, and heavy on the CPU).
// Under that warning, show the exact command that installs the GPU video driver for this PC.
webFrame.executeJavaScript('(' + (() => {
  let fix = null;
  const add = el => {
    if (el.querySelector('.lux-hwfix') || el.closest('.lux-hwfix')) return;
    const box = document.createElement('div');
    box.className = 'lux-hwfix';
    box.style.cssText = 'margin-top:8px;font-size:12px;line-height:1.45;opacity:.95';
    const say = document.createElement('div');
    say.textContent = 'Lux: this usually means the video driver for your graphics chip is missing. Run this in a terminal, then restart Lux. Still bad? Settings → Lux Plugins → Send diagnostics.';
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;gap:6px;align-items:center;margin-top:5px';
    const code = document.createElement('code');
    code.textContent = fix.cmd;
    code.style.cssText = 'flex:1;user-select:all;padding:4px 7px;border-radius:6px;background:rgba(0,0,0,.35);font-size:11.5px;word-break:break-all';
    const btn = document.createElement('button');
    btn.textContent = 'Copy';
    btn.style.cssText = 'padding:4px 10px;border:0;border-radius:6px;cursor:pointer;background:var(--brand-primary,#ff6a2b);color:#fff;font-size:12px';
    btn.onclick = e => { e.stopPropagation(); window.luxHw.copy(fix.cmd); btn.textContent = 'Copied'; setTimeout(() => (btn.textContent = 'Copy'), 1500); };
    row.append(code, btn);
    box.append(say, row);
    el.appendChild(box);
  };
  // Only new or changed text is checked (walking the whole page on every change kept the
  // processor busy in active chats).
  const RE = /using software (en|de)coding/i;
  const scan = (root = document.body || document.documentElement) => {
    if (!fix || !root) return;
    if (root.nodeType === 3) { if (RE.test(root.nodeValue) && root.parentElement) add(root.parentElement.parentElement || root.parentElement); return; }
    if (root.nodeType !== 1 || !RE.test(root.textContent || '')) return;
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n; (n = walk.nextNode());) {
      if (RE.test(n.nodeValue) && n.parentElement) add(n.parentElement.parentElement || n.parentElement);
    }
  };
  window.luxHw.fix().then(f => { fix = f; if (fix && document.body) scan(); });
  let pending = new Set(), q = false;
  const watch2 = () => new MutationObserver(muts => {
    if (!fix) return;
    for (const m of muts) { if (m.type === 'characterData') pending.add(m.target); else for (const n of m.addedNodes) pending.add(n); }
    if (q) return; q = true;
    setTimeout(() => { q = false; const list = pending; pending = new Set(); for (const n of list) if (n.isConnected) scan(n); }, 400);
  }).observe(document.documentElement, { childList: true, subtree: true, characterData: true });
  if (document.documentElement) watch2(); else document.addEventListener('DOMContentLoaded', watch2, { once: true });
}).toString() + ')()');

// Start-up check, on every PC: find what calls and streams need before anything breaks.
// Linux: missing video driver / sound tools / screen-share portal → one-click install (password
// prompt), then restart. Windows: graphics chip can't play video → link to the driver download.
// Also measures once whether this PC encodes video on the graphics chip (window.luxHwEncode),
// which the screen-share code uses to pick a lighter stream.
webFrame.executeJavaScript('(' + (() => {
  const LS = (() => { try { return window.localStorage; } catch { return null; } })();
  const hwInfo = async kind => {
    const out = {};
    for (const c of ['H264', 'VP8', 'VP9', 'AV1']) {
      const cfg = { type: 'webrtc', video: { contentType: 'video/' + c, width: 1920, height: 1080, bitrate: 4e6, framerate: 30 } };
      const r = await navigator.mediaCapabilities[kind === 'enc' ? 'encodingInfo' : 'decodingInfo'](cfg).catch(() => null);
      out[c] = !!(r && r.supported && r.powerEfficient);
    }
    return out;
  };
  window.luxHwEncode = hwInfo('enc');
  const bar = (key, title, text, buttons) => {
    document.getElementById('lux-deps')?.remove();
    const d = document.createElement('div');
    d.id = 'lux-deps';
    d.setAttribute('role', 'alert');
    d.style.cssText = 'position:fixed;top:var(--lux-titlebar,0px);left:0;right:0;z-index:2147483002;min-height:36px;display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:10px;padding:6px 44px;background:#2d5f86;color:#fff;font:14px/1.35 var(--font-sans,sans-serif);box-shadow:0 2px 10px #0006;text-align:center';
    const msg = document.createElement('span');
    const b = document.createElement('b'); b.textContent = title;
    msg.append(b, ' · ', text);
    d.append(msg);
    for (const [label, fn, main] of buttons) {
      const btn = document.createElement('button');
      btn.textContent = label;
      btn.style.cssText = 'flex:none;padding:4px 12px;border-radius:4px;border:1px solid #fff;cursor:pointer;font-weight:600;' + (main ? 'background:#fff;color:#1d3f5a' : 'background:transparent;color:#fff');
      btn.onclick = e => { e.stopPropagation(); fn(btn); };
      d.append(btn);
    }
    if (key) {
      const x = document.createElement('button');
      x.textContent = '×'; x.title = 'Not now'; x.setAttribute('aria-label', 'Not now');
      x.style.cssText = 'position:absolute;right:10px;top:50%;transform:translateY(-50%);width:26px;height:26px;border:0;background:transparent;color:#fff;font-size:20px;cursor:pointer';
      x.onclick = () => { d.remove(); try { LS.setItem('lux-deps-dismissed', key); } catch {} };
      d.append(x);
    }
    document.body.appendChild(d);
    return d;
  };
  const copyRow = shown => {
    const c = document.createElement('code');
    c.textContent = shown;
    c.style.cssText = 'user-select:all;padding:3px 7px;border-radius:5px;background:#0005;font-size:12px;word-break:break-all';
    return c;
  };
  const offer = deps => {
    const key = deps.missing.map(m => m.what).join('|');
    if (LS && LS.getItem('lux-deps-dismissed') === key) return;
    const what = deps.missing.map(m => m.what).join(', ');
    const why = deps.missing[0].why;
    if (!deps.cmd) {   // unknown distro: say what's missing, no command to offer
      bar(key, 'Missing: ' + what, 'Without it ' + why + '. Install it with your system\'s software app.', []);
      return;
    }
    const failed = res => {
      const d = bar(key, 'Couldn\'t install', res.error === 'cancelled' ? 'The password prompt was closed. Try again, or run this in a terminal:' : 'Run this in a terminal instead:', [
        ['Copy', btn => { window.luxHw.copy(res.shown || deps.shown); btn.textContent = 'Copied'; }, true],
        ['Try again', () => install(), false]]);
      d.insertBefore(copyRow(res.shown || deps.shown), d.children[1]);
    };
    const install = () => {
      bar('', 'Installing ' + what + '…', 'Type your password in the window that opens. This can take a minute.', []);
      window.luxHw.install().then(res => {
        if (!res || res.ok) bar('', 'Installed', 'Restart Lux to use it.', [['Restart Lux', () => window.luxHw.relaunch(), true]]);
        else failed(res);
      }).catch(e => failed({ error: String(e && e.message) }));
    };
    bar(key, 'Lux needs ' + what, 'Without it ' + why + '. One click installs it (asks for your password).',
      [['Install now', install, true], ['Show command', () => failed({ error: 'manual', shown: deps.shown })]]);
  };
  const run = async () => {
    const deps = await window.luxHw.deps().catch(() => null);
    if (!deps) return;
    if (deps.missing.length) return offer(deps);
    if (deps.win && deps.driverPage) {
      const dec = await hwInfo('dec');
      if (dec.H264 || dec.VP9) return;
      const key = 'win-driver';
      if (LS && LS.getItem('lux-deps-dismissed') === key) return;
      bar(key, 'Your graphics driver may be out of date', 'Videos and streams are played by the processor, which makes them slow. Installing the newest driver usually fixes it.',
        [['Get the driver', () => window.luxHw.driverPage(), true]]);
    }
  };
  // Let Fluxer finish starting first.
  const start = () => setTimeout(() => run().catch(e => console.warn('lux: deps check failed', e && e.message)), 8000);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true }); else start();
}).toString() + ')()');

// Screen share: take video from the screen picker and audio from the "Lux Share Audio"
// mic, which carries every app's sound except Lux's (see shareaudio.js).
if (process.platform !== 'win32') webFrame.executeJavaScript(`(() => {
  const md = MediaDevices.prototype;
  const origDisplay = md.getDisplayMedia;
  md.getDisplayMedia = async function (constraints = {}) {
    console.warn('lux-share: getDisplayMedia', JSON.stringify(constraints));
    const stream = await origDisplay.call(this, { ...constraints, audio: false });
    await window.luxLightShare(stream);
    if (!constraints.audio) return stream;
    const started = await window.luxShareAudio(true);
    console.warn('lux-share: virtual mic started', started);
    if (!started) return stream;
    // Find the "Lux Share Audio" mic. Device names stay hidden until the page has used a mic
    // once, so open one briefly if they are blank; the new device can also take a few seconds.
    let mic = null, unlocked = false;
    for (let i = 0; i < 30 && !mic; i++) {
      const devs = await navigator.mediaDevices.enumerateDevices();
      mic = devs.find(d => d.kind === 'audioinput' && /^lux/i.test(d.label));
      if (!mic && !unlocked && devs.some(d => d.kind === 'audioinput' && !d.label)) {
        unlocked = true;
        try { (await navigator.mediaDevices.getUserMedia({ audio: true })).getTracks().forEach(t => t.stop()); } catch {}
        continue;
      }
      if (!mic) await new Promise(r => setTimeout(r, 300));
    }
    console.warn('lux-share: mic', mic ? mic.label : 'NOT FOUND');
    if (!mic) {
      window.luxShareAudio(false);
      console.error('lux-share: stream has no sound, the Lux Share Audio mic never appeared');
      window.luxPlugins('diag-offer', { title: 'Your stream has no sound', detail: 'Lux could not connect your computer sound to the stream, so viewers see it but cannot hear it. Stop the stream and start it again.' });
      return stream;
    }
    const audio = await navigator.mediaDevices.getUserMedia({ audio: {
      deviceId: { exact: mic.deviceId }, channelCount: 2, luxKeep: true,
      echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    const [track] = audio.getAudioTracks();
    stream.addTrack(track);
    const video = stream.getVideoTracks()[0];
    let done = false;
    const end = () => { if (done) return; done = true; track.stop(); window.luxShareAudio(false); };
    video.addEventListener('ended', end);
    const origStop = video.stop.bind(video);
    video.stop = () => { origStop(); end(); };
    return stream;
  };
})()`);

// Calls survive an audio device hiccup. When the speaker or mic driver resets mid-call
// (Windows: Voicemeeter, a headset waking up or switching, Bluetooth; Linux: a PipeWire
// restart), Chromium stops the call's sound and leaves it stopped, and Fluxer then drops the
// call. Lux restarts the sound (on the system default device if the chosen one is gone);
// if the call still drops, "Back to the call" below joins it again.
webFrame.executeJavaScript('(' + (() => {
  const AC = window.AudioContext;
  if (!AC || AC.__lux) return;
  const P = AC.prototype, realResume = P.resume, realSuspend = P.suspend;
  const paused = new WeakSet(), broken = new Map();   // context -> tries left
  P.suspend = function (...a) { paused.add(this); return realSuspend.apply(this, a); };
  P.resume = function (...a) { paused.delete(this); return realResume.apply(this, a); };
  const heal = async ctx => {
    const left = broken.get(ctx) || 0;
    if (ctx.state === 'closed' || paused.has(ctx) || left <= 0) return broken.delete(ctx);
    broken.set(ctx, left - 1);
    try {
      const sink = ctx.sinkId;
      if (sink && typeof sink === 'string' && P.setSinkId) {
        const devs = await navigator.mediaDevices.enumerateDevices();
        if (!devs.some(d => d.kind === 'audiooutput' && d.deviceId === sink)) await P.setSinkId.call(ctx, '');
      }
      await realResume.call(ctx);
    } catch (e) { console.warn('lux: audio restart failed:', e && e.message); }
    if (ctx.state === 'running') { broken.delete(ctx); console.warn('lux: call sound restarted after an audio device error'); }
  };
  const retry = () => { for (const ctx of broken.keys()) heal(ctx); };
  navigator.mediaDevices?.addEventListener('devicechange', () => setTimeout(retry, 500));
  setInterval(() => { if (broken.size) retry(); }, 2000);
  window.AudioContext = class AudioContext extends AC {
    constructor(...a) {
      super(...a);
      this.addEventListener('error', () => {
        if (paused.has(this)) return;   // a pause Fluxer chose stays paused
        broken.set(this, 30);           // keep trying for about a minute
        window.__luxRejoin?.rescue?.();
        setTimeout(() => heal(this), 300);
      });
    }
  };
  window.AudioContext.__lux = true;
}).toString() + ')()');

// Back to the call: when Lux reloads or restarts itself (update arrow, F5, Ctrl+R, tray Reload),
// main.js asks the page to note the voice channel you are in; after the reload Lux joins it again.
// Only for reloads Lux does itself, within 10 minutes; quitting Lux normally never rejoins.
webFrame.executeJavaScript(`(() => {
  let req = null, store = null;
  const voice = () => {
    if (store) return store;
    try {
      if (!req) globalThis.rspackChunkfluxer_app?.push([[Symbol()], {}, r => { req = r; }]);
      // Fluxer's voice store: the module whose code has withEngine( and getCurrentUserVoiceState.
      for (const id in req?.m || {}) {
        const src = String(req.m[id]);
        if (!src.includes('withEngine(') || !src.includes('getCurrentUserVoiceState')) continue;
        const d = req(id)?.default;
        if (d && typeof d.withEngine === 'function' && 'channelId' in d && 'connected' in d) return (store = d);
      }
    } catch {}
    return null;
  };
  // Fluxer deletes window.localStorage once it has started; keep our own handle from start-up.
  const LS = (() => { try { return window.localStorage; } catch { return null; } })();
  // After an audio device error: if the call drops within 30 s without you pressing anything,
  // join the same channel again.
  let rescueT = 0, lastInput = 0;
  for (const ev of ['pointerdown', 'keydown']) window.addEventListener(ev, () => { lastInput = Date.now(); }, true);
  window.__luxRejoin = {
    rescue() {
      const v = voice();
      if (!v || !v.connected || !v.channelId) return;
      const g = v.guildId || null, c = v.channelId, until = Date.now() + 30000;
      let down = 0;
      clearInterval(rescueT);
      rescueT = setInterval(() => {
        const s = voice();
        if (!s) return clearInterval(rescueT);
        if (s.connected || s.connecting) { down = 0; if (Date.now() > until) clearInterval(rescueT); return; }
        if (!down && Date.now() > until) return clearInterval(rescueT);
        if (s.channelId && s.channelId !== c) return clearInterval(rescueT);
        if (Date.now() - lastInput < 3000) return clearInterval(rescueT);   // you hung up yourself
        if (++down < 2) return;
        clearInterval(rescueT);
        try { s.withEngine('join', e => e.connectToVoiceChannel(g, c)); console.warn('lux: call dropped after an audio device error, rejoined'); }
        catch (e) { console.warn('lux: could not rejoin the call:', e.message); }
      }, 1000);
    },
    save() {
      const v = voice();
      if (v && v.connected && v.channelId && LS)
        LS.setItem('lux-rejoin', JSON.stringify({ g: v.guildId || null, c: v.channelId, t: Date.now() }));
    },
  };
  // On a reload the preload can run before the page's storage exists ("localStorage is not
  // defined"); read it only when it is there, and never let it throw.
  let want = null;
  try { want = JSON.parse(LS.getItem('lux-rejoin') || 'null'); LS.removeItem('lux-rejoin'); } catch {}
  // Updates can take a while (download, password prompt, install): allow 10 minutes.
  if (!want || Date.now() - want.t > 600000) return;
  let tries = 0;
  const go = setInterval(() => {
    const v = voice();
    if (++tries > 60) return clearInterval(go);
    if (!v || tries < 5) return;   // give Fluxer a few seconds to load servers and voice
    if (v.connected || v.connecting) return clearInterval(go);
    clearInterval(go);
    try { v.withEngine('join', e => e.connectToVoiceChannel(want.g, want.c)); console.warn('lux: rejoined the call'); }
    catch (e) { console.warn('lux: could not rejoin the call:', e.message); }
  }, 1000);
})()`);

webFrame.executeJavaScript(`(() => {
  const fixSdp = sdp => {
    if (typeof sdp !== 'string') return sdp;
    const eol = sdp.includes('\\r\\n') ? '\\r\\n' : '\\n';
    const lines = sdp.split(/\\r?\\n/);
    const params = {};
    for (const l of lines) {
      const m = /^a=fmtp:(\\d+) (.*)$/.exec(l);
      if (!m) continue;
      const p = params[m[1]] ||= {};
      for (const kv of m[2].trim().split(';')) {
        const i = kv.indexOf('=');
        const k = (i < 0 ? kv : kv.slice(0, i)).trim();
        if (k && !(k in p)) p[k] = i < 0 ? null : kv.slice(i + 1).trim();
      }
    }
    const out = [];
    let seenMsid = new Set();
    for (const l of lines) {
      if (l.startsWith('m=')) seenMsid = new Set();
      if (l.startsWith('a=msid:')) {
        // Chromium rejects a stream id listed twice in one section; keep the first.
        const streamId = l.split(' ')[0];
        if (seenMsid.has(streamId)) continue;
        seenMsid.add(streamId);
      }
      const m = /^a=fmtp:(\\d+) /.exec(l);
      out.push(m ? 'a=fmtp:' + m[1] + ' ' + Object.entries(params[m[1]])
        .map(([k, v]) => v === null ? k : k + '=' + v).join(';') : l);
    }
    return out.join(eol);
  };
  const P = RTCPeerConnection.prototype;
  for (const name of ['setRemoteDescription', 'setLocalDescription']) {
    const orig = P[name];
    P[name] = function (desc, ...rest) {
      if (desc && typeof desc.sdp === 'string') {
        const fixed = fixSdp(desc.sdp);
        if (fixed !== desc.sdp) desc = { type: desc.type, sdp: fixed };
      }
      return orig.call(this, desc, ...rest);
    };
  }
})()`);

webFrame.executeJavaScript('(' + luxUi.toString() + ')()');

// X plugin. Sent X/Twitter post links go out as fixupx.com links, so Fluxer's preview shows the
// post itself instead of X's login wall. Bluesky is hidden from profiles and Connections.
webFrame.executeJavaScript('(' + (() => {
  let plug = null;
  const load = () => window.luxPlugins('get').then(p => { plug = p; });
  load(); setInterval(load, 5000);
  const X = /https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/(\w{1,15}\/status\/\d+[^\s<>)\]]*)/gi;
  const fix = body => {
    if (!plug || typeof body !== 'string' || !/https?:/i.test(body)) return body;
    try {
      const j = JSON.parse(body);
      if (typeof j.content !== 'string') return body;
      if (plug.cleanLinks) j.content = j.content.replace(/https?:\/\/[^\s<>]+/gi, clean);
      if (plug.xLinks) j.content = j.content.replace(X, 'https://fixupx.com/$1');
      return JSON.stringify(j);
    } catch { return body; }
  };
  // ClearURLs-style: drop tracking parameters and keep everything else as typed.
  const TRACK = /^(utm_\w+|fbclid|gclid|gclsrc|dclid|msclkid|yclid|twclid|igsh|igshid|mc_cid|mc_eid|_hsenc|_hsmi|mkt_tok|ref_src|ref_url|si|feature|share_id|rcm|wt_mc|spm|scm|trk|trackingId|_ga|_gl|oly_\w+|vero_\w+)$/i;
  const PER_SITE = { 'x.com': /^(s|t)$/, 'twitter.com': /^(s|t)$/, 'fixupx.com': /^(s|t)$/, 'reddit.com': /^(share_id|context|rdt)$/,
    'tiktok.com': /^(_r|_t|is_from_webapp|sender_device|web_id)$/, 'amazon.com': /^(ref|ref_|pd_rd_\w+|pf_rd_\w+|psc|content-id|crid|sprefix|qid)$/ };
  const clean = raw => {
    let tail = '';
    const m = /[).,!?]+$/.exec(raw);
    if (m) { tail = m[0]; raw = raw.slice(0, -tail.length); }
    try {
      const u = new URL(raw);
      const host = u.hostname.replace(/^(www|m|mobile|old)\./, '');
      const site = Object.keys(PER_SITE).find(h => host === h || host.endsWith('.' + h));
      let dropped = false;
      for (const k of [...u.searchParams.keys()]) {
        if (TRACK.test(k) || (site && PER_SITE[site].test(k))) { u.searchParams.delete(k); dropped = true; }
      }
      if (!dropped) return raw + tail;
      return u.toString().replace(/\?$/, '') + tail;
    } catch { return raw + tail; }
  };
  window.__luxClean = clean;
  const isSend = (method, url) => /post|patch/i.test(method || '') && /\/channels\/\d+\/messages(\/\d+)?(\?|$)/.test(String(url));
  const of = window.fetch;
  window.fetch = function (input, init) {
    const url = typeof input === 'string' ? input : input && input.url;
    if (init && isSend(init.method, url)) init = { ...init, body: fix(init.body) };
    return of.call(this, input, init);
  };
  const oo = XMLHttpRequest.prototype.open, os = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (m, u, ...r) { this.__lux = isSend(m, u); return oo.call(this, m, u, ...r); };
  XMLHttpRequest.prototype.send = function (b) { return os.call(this, this.__lux ? fix(b) : b); };

  const hide = () => {
    const on = plug && plug.hideBluesky;
    document.documentElement.classList.toggle('lux-no-bsky', !!on);
    if (!on) return;
    for (const el of document.querySelectorAll('img[alt*="Bluesky" i], img[src*="bluesky" i], img[src*="bsky" i], [aria-label*="Bluesky" i], a[href*="bsky.app"]')) {
      const box = el.closest('li, [role="listitem"], [class*="connection" i], [class*="Connection"], button, a') || el;
      box.style.display = 'none';
    }
    for (const el of document.querySelectorAll('button, [role="button"], [role="menuitem"]')) {
      if (/^\s*Bluesky\s*$/i.test(el.textContent || '')) el.style.display = 'none';
    }
  };
  let q = false;
  const watch1 = () => new MutationObserver(() => { if (q) return; q = true; requestAnimationFrame(() => { q = false; hide(); }); })
    .observe(document.documentElement, { childList: true, subtree: true });
  if (document.documentElement) watch1(); else document.addEventListener('DOMContentLoaded', watch1, { once: true });
}).toString() + ')()');

// Blur media: an eye button on pictures and videos in chat. Blurred ones are remembered by
// address in ~/.config/lux/blurred.json, so they stay blurred everywhere they show up again.
webFrame.executeJavaScript('(' + (() => {
  let on = true, set = new Set();
  const load = async () => {
    const p = await window.luxPlugins('get'); on = !!(p && p.blurMedia);
    set = new Set(await window.luxPlugins('blurred') || []);
    document.documentElement.classList.toggle('lux-blur-on', on);
    apply();
  };
  const key = el => {
    const src = el.currentSrc || el.src || (el.querySelector && el.querySelector('source')?.src) || el.poster || '';
    try { const u = new URL(src, location.href); return u.origin + u.pathname; } catch { return ''; }
  };
  const MEDIA = '[role="article"] img:not([class*="emoji" i]):not([class*="avatar" i]):not([class*="Avatar"]), [role="article"] video';
  const big = el => (el.clientWidth || el.width) >= 48 && (el.clientHeight || el.height) >= 48;
  const apply = () => {
    for (const el of document.querySelectorAll(MEDIA)) {
      const k = key(el);
      el.classList.toggle('lux-blurred', on && !!k && set.has(k));
    }
  };
  const style = document.createElement('style');
  style.textContent = `
    .lux-blurred { filter: blur(28px) !important; transition: filter .2s; }
    .lux-blur-btn { position: fixed; z-index: 2147483001; width: 30px; height: 30px; border: 0; border-radius: 999px; cursor: pointer;
      display: grid; place-items: center; color: #fff; background: #000a; backdrop-filter: blur(10px); opacity: .9; }
    .lux-blur-btn:hover { opacity: 1; background: #000d; }
    .lux-blur-btn svg { width: 17px; height: 17px; }`;
  const eye = (shut) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>${shut ? '<path d="M3 3l18 18"/>' : ''}</svg>`;
  let btn = null, target = null, hideT = null;
  const place = () => {
    if (!btn || !target || !target.isConnected) return;
    const r = target.getBoundingClientRect();
    btn.style.left = (r.left + 8) + 'px'; btn.style.top = (r.top + 8) + 'px';
  };
  const show = el => {
    if (!btn) {
      btn = document.createElement('button');
      btn.className = 'lux-blur-btn';
      btn.onmouseenter = () => clearTimeout(hideT);
      btn.onmouseleave = () => { hideT = setTimeout(() => btn && btn.remove(), 300); };
      btn.onclick = async e => {
        e.preventDefault(); e.stopPropagation();
        const k = key(target); if (!k) return;
        const now = !set.has(k);
        set = new Set(await window.luxPlugins('blur', { key: k, on: now }) || []);
        apply(); show(target);
      };
    }
    target = el;
    const b = set.has(key(el));
    btn.innerHTML = eye(!b);
    btn.title = b ? 'Unblur' : 'Blur this (stays blurred)';
    btn.setAttribute('aria-label', btn.title);
    if (!btn.isConnected) document.body.appendChild(btn);
    clearTimeout(hideT); place();
  };
  const start = () => {
    document.head.appendChild(style);
    load(); setInterval(load, 5000);
    document.addEventListener('mouseover', e => {
      if (!on) return;
      const el = e.target.closest && e.target.closest('[role="article"] img, [role="article"] video');
      if (el && el.matches(MEDIA) && big(el)) show(el);
      else if (btn && e.target !== btn && !btn.contains(e.target) && !(target && target.contains && target.contains(e.target))) {
        clearTimeout(hideT); hideT = setTimeout(() => btn && btn.remove(), 300);
      }
    }, true);
    document.addEventListener('scroll', place, true);
    let q = false;
    new MutationObserver(() => { if (q) return; q = true; requestAnimationFrame(() => { q = false; apply(); }); })
      .observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['src'] });
  };
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start, { once: true });
}).toString() + ')()');

// Diagnostics, page side: keeps track of call connections so a report can say whether the
// mic is sending sound, and measures what the page can see (codecs, audio devices, mic level).
webFrame.executeJavaScript('(' + (() => {
  const pcs = window.__luxPcs = new Set();
  const PC = window.RTCPeerConnection;
  if (PC && !PC.__lux) {
    const Wrapped = function (...a) { const pc = new PC(...a); pcs.add(pc); pc.addEventListener('connectionstatechange', () => { if (pc.connectionState === 'closed') pcs.delete(pc); }); return pc; };
    Wrapped.prototype = PC.prototype; Object.setPrototypeOf(Wrapped, PC); Wrapped.__lux = true;
    window.RTCPeerConnection = Wrapped;
  }
  const wait = ms => new Promise(r => setTimeout(r, ms));
  window.__luxDiag = async () => {
    const out = [];
    try {
      const res = [];
      for (const [name, type] of [['H264', 'video/H264'], ['VP8', 'video/VP8'], ['VP9', 'video/VP9'], ['AV1', 'video/AV1']]) {
        const cfg = { type: 'webrtc', video: { contentType: type, width: 1920, height: 1080, bitrate: 4e6, framerate: 30 } };
        const [e, d] = await Promise.all([navigator.mediaCapabilities.encodingInfo(cfg), navigator.mediaCapabilities.decodingInfo(cfg)]);
        const v = x => !x.supported ? 'no' : x.powerEfficient ? 'hw' : 'sw';
        res.push(`${name} enc ${v(e)} dec ${v(d)}`);
      }
      out.push('Video codecs (hw = graphics chip, sw = processor): ' + res.join(' · '));
    } catch (e) { out.push('Video codecs: check failed ' + e.message); }
    try {
      const devs = await navigator.mediaDevices.enumerateDevices();
      for (const kind of ['audioinput', 'audiooutput', 'videoinput']) {
        const l = devs.filter(d => d.kind === kind);
        out.push(`${kind}: ${l.length} · ${l.map(d => (d.label || '?').slice(0, 50)).join(' | ')}`);
      }
    } catch (e) { out.push('Devices: ' + e.message); }
    // One second of the camera: does it open and show a picture?
    try {
      const devs = await navigator.mediaDevices.enumerateDevices();
      if (!devs.some(d => d.kind === 'videoinput')) out.push('Camera test: no camera');
      else {
        const s = await navigator.mediaDevices.getUserMedia({ video: true });
        const t = s.getVideoTracks()[0], v = document.createElement('video');
        v.muted = true; v.srcObject = s; await v.play().catch(() => {}); await wait(1200);
        const c = document.createElement('canvas'); c.width = 32; c.height = 18;
        const g = c.getContext('2d'); g.drawImage(v, 0, 0, 32, 18);
        const px = g.getImageData(0, 0, 32, 18).data; let sum = 0; for (let i = 0; i < px.length; i += 4) sum += px[i] + px[i + 1] + px[i + 2];
        const lum = sum / (px.length / 4) / 3;
        out.push(`Camera test: "${(t.label || '?').slice(0, 50)}" ${v.videoWidth}×${v.videoHeight} · brightness ${lum.toFixed(0)}/255 ${!v.videoWidth || lum < 3 ? '(BLACK: no picture reaches Lux)' : 'ok'}`);
        s.getTracks().forEach(x => x.stop());
      }
    } catch (e) { out.push('Camera test: ' + (e.name === 'NotReadableError' ? 'BUSY (another app is using it) ' : 'failed: ') + e.name + ' ' + e.message); }
    // In a call: is our audio leaving, and does theirs arrive?
    let n = 0;
    for (const pc of pcs) {
      if (pc.connectionState !== 'connected') continue;
      try {
        const st = await pc.getStats(); const parts = [];
        st.forEach(r => {
          if (r.kind !== 'audio') return;
          if (r.type === 'media-source') parts.push(`mic level ${(r.audioLevel || 0).toFixed(3)}`);
          if (r.type === 'outbound-rtp') parts.push(`sent ${Math.round((r.bytesSent || 0) / 1024)} KB`);
          if (r.type === 'inbound-rtp') parts.push(`received ${Math.round((r.bytesReceived || 0) / 1024)} KB level ${(r.audioLevel || 0).toFixed(3)} lost ${r.packetsLost || 0}`);
        });
        st.forEach(r => { if (r.type === 'outbound-rtp' && r.kind === 'video' && r.qualityLimitationReason && r.qualityLimitationReason !== 'none') parts.push(`video limited by ${r.qualityLimitationReason}`); });
        out.push(`Call connection ${++n}: ${parts.join(' · ') || 'no audio'}`);
      } catch {}
    }
    if (!n) out.push('Call: not in a call right now (join one and send again to check voice)');
    out.push(`Window ${innerWidth}×${innerHeight} @${devicePixelRatio}x · ${navigator.language}`);
    return out;
  };
}).toString() + ')()');

// Self-help: catch the usual mistakes while they happen and say what to do.
// - Camera or mic won't start because another app has it → name the app.
// Every warning's main button sends diagnostics.
webFrame.executeJavaScript('(' + (() => {
  const md = navigator.mediaDevices;
  if (!md || md.__luxHelp) return;
  md.__luxHelp = true;
  let shown = {};
  // Warnings show as a Discord-style bar across the top. Dismissing (×) hides that exact
  // warning for good; it only comes back if something changes (different text, other app...).
  // Fluxer deletes window.localStorage once it has started; keep our own handle from start-up.
  const LS = (() => { try { return window.localStorage; } catch { return null; } })();
  const dismissed = () => { try { return JSON.parse(LS.getItem('lux-bar-dismissed') || '{}'); } catch { return {}; } };
  const toast = (key, title, text, extra) => {
    const sig = String(title + '|' + text).replace(/\d+/g, '#').slice(0, 300);
    if (dismissed()[key] === sig) return;
    if (shown[key] && Date.now() - shown[key] < 10 * 60000) return;
    shown[key] = Date.now();
    document.getElementById('lux-help')?.remove();
    const d = document.createElement('div');
    d.id = 'lux-help';
    d.setAttribute('role', 'alert');
    d.style.cssText = 'position:fixed;top:var(--lux-titlebar,0px);left:0;right:0;z-index:2147483002;min-height:36px;display:flex;align-items:center;justify-content:center;gap:12px;padding:6px 44px;background:#c27c0e;color:#fff;font:14px/1.35 var(--font-sans,sans-serif);box-shadow:0 2px 10px #0006;text-align:center';
    d.innerHTML = `<span><b>${title}</b> · <span style="opacity:.95">${text}</span></span>
      <button data-a="send" style="flex:none;padding:4px 12px;border-radius:4px;border:1px solid #fff;background:transparent;color:#fff;font-weight:600;cursor:pointer">Send diagnostics</button>
      <button data-a="close" title="Dismiss" aria-label="Dismiss" style="position:absolute;right:10px;top:50%;transform:translateY(-50%);width:26px;height:26px;border:0;border-radius:4px;background:transparent;color:#fff;font-size:20px;line-height:1;cursor:pointer">×</button>`;
    d.onclick = e => {
      const a = e.target.dataset && e.target.dataset.a;
      if (!a) return;
      d.remove();
      if (a === 'close') { const m = dismissed(); m[key] = sig; try { LS.setItem('lux-bar-dismissed', JSON.stringify(m)); } catch {} }
      if (a === 'send') window.luxPlugins('diag-offer', { title, detail: d.innerText.replace(/Send diagnostics|×/g, '').trim() + (extra ? ' ' + extra : '') });
    };
    document.body.appendChild(d);
  };
  const esc = t => String(t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const busy = async (kind, err) => {
    const h = await window.luxPlugins('holders').catch(() => null) || { mic: [], cam: [] };
    const who = kind === 'camera' ? h.cam : h.mic;
    toast('busy-' + kind, `Your ${kind} won't start`, who.length
      ? `It is being used by <b>${esc(who.join(', '))}</b>. Close that app (or leave its call), then try again.`
      : `Another app may be using it (Discord, Fluxer's own app, OBS, Zoom, a browser call). Close it and try again. If none is open, unplug and replug the ${kind}.`, err);
  };
  // Wrap getUserMedia: a "device in use" failure gets an explanation instead of silence.
  const gum = md.getUserMedia.bind(md);
  md.getUserMedia = async c => {
    try { return await gum(c); } catch (e) {
      if (e && (e.name === 'NotReadableError' || e.name === 'TrackStartError' || e.name === 'AbortError'))
        busy(c && c.video ? 'camera' : 'microphone', e.name + ': ' + e.message);
      throw e;
    }
  };
}).toString() + ')()');

// Stream sound check: while you share your screen, a small badge at the bottom-left says
// whether sound is going out with it, so whoever streams always knows:
//   green  "Sound is shared"           shown as soon as sound goes out; hides after 2 s of silence
//   red    "No sound in your stream"   the stream has no sound at all (stays until you stop)
// Injected last, so it sees the final stream after Lux's other share tweaks.
webFrame.executeJavaScript(`(() => {
  const md = MediaDevices.prototype, orig = md.getDisplayMedia;
  // Fluxer removes window.localStorage after it loads; keep a handle from before that.
  const LS = (() => { try { return window.localStorage; } catch { return null; } })();
  let badge = null, hideT = 0, ctx = null, track = null;
  const show = (color, text, tip) => {
    if (!badge) {
      badge = document.createElement('div');
      badge.id = 'lux-share-sound';
      badge.style.cssText = 'position:fixed;left:12px;bottom:84px;z-index:2147483001;padding:5px 10px;border-radius:999px;font:600 12px/1.2 var(--font-sans,sans-serif);color:#fff;box-shadow:0 2px 10px #0006;pointer-events:auto;cursor:default';
      // Drag it anywhere; Lux remembers the spot.
      try { const p = JSON.parse(LS.getItem('lux-share-sound-pos') || 'null'); if (p) Object.assign(badge.style, { left: p.x + 'px', top: p.y + 'px', bottom: 'auto' }); } catch {}
      badge.style.cursor = 'grab'; badge.style.userSelect = 'none'; badge.style.touchAction = 'none';
      let d = null;
      badge.onpointerdown = e => { if (e.button) return; const r = badge.getBoundingClientRect(); d = { dx: e.clientX - r.left, dy: e.clientY - r.top }; badge.setPointerCapture(e.pointerId); badge.style.cursor = 'grabbing'; };
      badge.onpointermove = e => {
        if (!d) return;
        const x = Math.min(innerWidth - badge.offsetWidth - 4, Math.max(4, e.clientX - d.dx)), y = Math.min(innerHeight - badge.offsetHeight - 4, Math.max(4, e.clientY - d.dy));
        Object.assign(badge.style, { left: x + 'px', top: y + 'px', bottom: 'auto' });
      };
      badge.onpointerup = () => {
        if (!d) return; d = null; badge.style.cursor = 'grab';
        try { LS.setItem('lux-share-sound-pos', JSON.stringify({ x: badge.offsetLeft, y: badge.offsetTop })); } catch {}
      };
      document.body.appendChild(badge);
    }
    if (badge.textContent === text) return;  // only touch the page when the state changes
    badge.style.background = color; badge.textContent = text; badge.title = tip;
  };
  const hide = () => { clearTimeout(hideT); hideT = 0; badge?.remove(); badge = null; };
  const noSound = (text, tip) => { clearTimeout(hideT); hideT = 0; show('#b3261e', text, tip); };
  const stop = () => {
    hide();
    try { ctx?.close(); } catch {}
    ctx = null; track = null;
  };
  // Sound detector. It runs on the browser's own audio thread, which is already handling the
  // stream's sound, and only messages the page when sound starts or stops. The page has no
  // timers or polling.
  const DETECTOR = 'registerProcessor("lux-sound", class extends AudioWorkletProcessor {' +
    'constructor() { super(); this.on = false; this.quiet = 0; }' +
    'process(inputs) {' +
    '  const ch = inputs[0] && inputs[0][0]; let loud = false;' +
    '  if (ch) for (let i = 0; i < ch.length; i += 4) if (ch[i] > 0.003 || ch[i] < -0.003) { loud = true; break; }' +
    '  if (loud) { this.quiet = 0; if (!this.on) { this.on = true; this.port.postMessage(1); } }' +
    '  else if (this.on && ++this.quiet > 40) { this.on = false; this.port.postMessage(0); }' +
    '  return true; } });';
  let detectorUrl = null;
  const watch = async au => {
    ctx = new AudioContext();
    const my = ctx;
    detectorUrl = detectorUrl || URL.createObjectURL(new Blob([DETECTOR], { type: 'text/javascript' }));
    await ctx.audioWorklet.addModule(detectorUrl);
    if (ctx !== my) return;  // sharing stopped while it was loading
    const node = new AudioWorkletNode(ctx, 'lux-sound', { numberOfOutputs: 0 });
    ctx.createMediaStreamSource(new MediaStream([au])).connect(node);
    node.port.onmessage = ({ data }) => {
      if (track !== au) return;
      if (data) { clearTimeout(hideT); hideT = 0; show('#2e7d32', '🔊 Sound is shared', 'People watching your stream hear your computer\\'s sound.'); }
      else { clearTimeout(hideT); hideT = setTimeout(hide, 2000); }  // one-shot: gone after 2 s of silence
    };
    if (ctx.state !== 'running') ctx.resume().catch(() => {});
  };
  md.getDisplayMedia = async function (...a) {
    const stream = await orig.apply(this, a);
    try {
      stop();
      const v = stream.getVideoTracks()[0], au = stream.getAudioTracks()[0];
      // Read the starting state once.
      if (!au || au.readyState === 'ended') noSound('🔇 No sound in your stream', 'Your screen share has no sound. Stop sharing and start again with sound turned on.');
      else {
        track = au;
        au.addEventListener('ended', () => { if (track === au) noSound('🔇 Stream sound stopped', 'The sound part of your stream ended. Stop sharing and start again.'); }, { once: true });
        watch(au).catch(e => console.warn('lux: share sound check failed', e && e.message));
      }
      v?.addEventListener('ended', stop, { once: true });
    } catch (e) { console.warn('lux: share sound check failed', e && e.message); }
    return stream;
  };
  // Hover tips for the kinds of screen share.
  const TIPS = {
    'screen': 'Your whole monitor: everything on it, including pop-ups and notifications.',
    'entire screen': 'Your whole monitor: everything on it, including pop-ups and notifications.',
    'window': 'One app window only. Other windows and notifications stay private. If the window is minimized, viewers see a frozen picture.',
    'desktop window': 'One app window only. Other windows and notifications stay private.',
    'application': 'One app only, and only its sound (where your system supports it).',
    'applications': 'One app only, and only its sound (where your system supports it).',
    'tab': 'A single browser tab (only from a web browser).',
    'shared window audio': 'Only the sound of the window you share. Other apps and your call stay out of the stream.',
    'screen share audio': 'Send your computer\\'s sound along with the picture.',
    'screen share sound': 'Send your computer\\'s sound along with the picture.',
    'screen share audio boost': 'Makes the stream\\'s sound louder for everyone watching.',
    'streaming mode': 'Hides personal details (email, invite links, notes) while you stream.',
  };
  // The Streaming mode presets (Gaming / Screen share / Custom) in the stream settings menu.
  const MODE_TIPS = {
    'gaming': 'Gaming: smooth motion (60 FPS) at up to 1440p. Best for games and videos. Small text can look soft.',
    'screen share': 'Screen share: sharp, readable text at up to 1080p, 30 FPS. Best for code, documents and web pages. Fast motion looks choppy.',
    'custom': 'Custom: you pick the numbers. After choosing it, two more rows appear below: Resolution and Frame rate (hover them to open). Options with a badge need the paid plan.',
  };
  // Audio processing window: the profiles, the toggles and every noise suppression choice.
  const NOISE_TIPS = {
    'focused voice': 'Fluxer picks the cleanup for you: noise removal, echo cancelling and level control. Best for most people.',
    'direct input': 'Your mic exactly as it is, nothing removed. Best for a good mic in a quiet room, or for music.',
    'custom': 'Choose each cleanup step yourself below.',
    'none': 'No noise removal. Everything your mic hears is sent.',
    'webrtc': 'Light, built-in noise removal. Cheap on the CPU; handles fans and hum, not keyboards or dogs.',
    'noise gate': 'Silences your mic until you speak loudly enough. Removes quiet noise between words, but not noise while you talk. Can cut off soft words.',
    'speex': 'Older, light noise removal. Gentle; can make your voice a little hollow.',
    'rnnoise': 'AI noise removal (small model). Good at keyboards, fans and clicks; light on the CPU. A solid default.',
    'gtcrn': 'Newer AI noise removal, a step up from RNNoise with a similar light CPU cost.',
    'deepfilternet': 'The strongest AI noise removal: the cleanest voice, even with loud noise around. Uses the most CPU.',
    'echo cancellation': 'Stops what comes out of your speakers from going back into your mic. Turn off if you use headphones and your voice sounds odd.',
    'automatic gain control': 'Raises or lowers your mic on its own so you are always heard. Turn off if your volume keeps pumping up and down.',
  };
  const inNoise = () => [...document.querySelectorAll('[role=dialog] h1,[role=dialog] h2,[role=dialog] h3,[role=dialog] [class*=title i]')].some(h => /audio processing/i.test(h.textContent || ''));
  // Lux's own tooltip: the browser's title tooltips don't appear over Fluxer's menus.
  let tipEl = null, tipFor = null, tipTimer = 0;
  const hideTip = () => { clearTimeout(tipTimer); tipEl?.remove(); tipEl = null; tipFor = null; };
  // Tips are found when you hover, by looking at what is under the pointer and the rows
  // around it. Nothing scans the page and nothing runs on a timer.
  const ROW = '[role=option],[role=radio],[role=menuitemradio],[role=menuitemcheckbox],[role=menuitem],[role=tab],label,button';
  const lookup = el => {
    const pre = el.closest && el.closest('[data-lux-tip]');
    if (pre) return [pre, pre.dataset.luxTip];
    for (let n = el, i = 0; n && n !== document.body && i < 6; n = n.parentElement, i++) {
      if (n.id === 'lux-tip') return null;
      if (n.getAttribute('role') === 'listbox') break;
      const isRow = n.matches(ROW);
      const cands = isRow ? [n, ...n.querySelectorAll('div,span,p,label')].slice(0, 12) : [n];
      for (const c of cands) {
        if (c.childElementCount > 3) continue;
        const txt = (c.textContent || '').trim().toLowerCase();
        if (!txt || txt.length > 40) continue;
        if (c.closest('[data-flx="voice.stream-settings-menu-content.mode-title"]') || c.querySelector('[data-flx="voice.stream-settings-menu-content.mode-title"]')) {
          if (MODE_TIPS[txt]) return [c.closest('[role^=menuitem]') || c.parentElement, MODE_TIPS[txt]];
        }
        if (NOISE_TIPS[txt] && inNoise()) return [c.closest('[role=option],[role=radio],[role=menuitemradio],label') || c.parentElement?.closest('label') || c, NOISE_TIPS[txt]];
        if (TIPS[txt] && (isRow || c.closest(ROW))) return [c.closest(ROW) || c, TIPS[txt]];
      }
    }
    return null;
  };
  document.addEventListener('pointerover', e => {
    if (tipFor && tipFor.contains(e.target)) return;
    const hit = lookup(e.target);
    const t = hit && hit[0];
    if (t === tipFor) return;
    hideTip();
    if (!t || !hit[1] || hit[1].length < 3) return;
    tipFor = t;
    const text = hit[1];
    tipTimer = setTimeout(() => {
      if (tipFor !== t || !t.isConnected) return;
      tipEl = document.createElement('div');
      tipEl.id = 'lux-tip';
      tipEl.textContent = text;
      tipEl.style.cssText = 'position:fixed;z-index:2147483647;max-width:300px;padding:7px 10px;border-radius:8px;background:#111;color:#eee;font:13px/1.35 var(--font-sans,sans-serif);box-shadow:0 4px 16px #000a;pointer-events:none';
      document.body.appendChild(tipEl);
      const r = t.getBoundingClientRect(), w = tipEl.offsetWidth, h = tipEl.offsetHeight;
      let x = r.right + 10, y = r.top + r.height / 2 - h / 2;
      if (x + w > innerWidth - 8) x = Math.max(8, r.left - w - 10);
      if (x < 8 || (x < r.right && x + w > r.left)) { x = Math.min(Math.max(8, r.left), innerWidth - w - 8); y = r.bottom + 8; }
      tipEl.style.left = x + 'px'; tipEl.style.top = Math.max(8, Math.min(y, innerHeight - h - 8)) + 'px';
    }, 350);
  }, true);
  document.addEventListener('pointerdown', hideTip, true);
  document.addEventListener('scroll', hideTip, true);
})()`);

// Blur and dim the wallpaper once into a ready picture. A live CSS blur on the wallpaper gets
// redone whenever the window redraws, which is every video frame during a call.
webFrame.executeJavaScript(`(() => {
  let last = '', url = null, soon = 0, busy = false;
  const bake = async () => {
    const cs = getComputedStyle(document.documentElement);
    const raw = cs.getPropertyValue('--lux-wallpaper').trim();
    const src = raw.startsWith('url(') ? raw.slice(4, -1).trim().replace(/^["']|["']$/g, '') : '';
    const wall = cs.getPropertyValue('--wall').trim() || 'none';
    const W = innerWidth + 80, H = innerHeight + 80, key = [src, wall, W, H].join('|');
    if (key === last || busy) return;
    if (!src) { last = key; document.documentElement.classList.remove('lux-baked'); return; }
    busy = true;
    try {
      const img = new Image(); img.src = src; await img.decode();
      const c = document.createElement('canvas'); c.width = W; c.height = H;
      const g = c.getContext('2d'); g.filter = wall;
      const k = Math.max(W / img.width, H / img.height), w = img.width * k, h = img.height * k;
      g.drawImage(img, (W - w) / 2, (H - h) / 2, w, h);
      const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.9));
      const next = URL.createObjectURL(blob);
      document.documentElement.style.setProperty('--lux-wall-baked', 'url("' + next + '")');
      document.documentElement.classList.add('lux-baked');
      if (url) setTimeout(URL.revokeObjectURL, 1000, url);
      url = next; last = key;
    } catch (e) { document.documentElement.classList.remove('lux-baked'); console.warn('lux: wallpaper bake', e && e.message); }
    busy = false;
  };
  const later = () => { clearTimeout(soon); soon = setTimeout(bake, 400); };
  addEventListener('resize', later);
  const watch = () => new MutationObserver(later).observe(document.head, { childList: true, subtree: true, characterData: true });
  if (document.head) { watch(); later(); } else addEventListener('DOMContentLoaded', () => { watch(); later(); }, { once: true });
})()`);

// Remember volumes per person: Fluxer saves a stream's volume (and the in-call slider) only
// for that one session, so they reset every time someone rejoins or restarts a stream.
// Lux stores them per person and puts them back whenever that person shows up again.
webFrame.executeJavaScript(`(() => {
  const LS = (() => { try { return window.localStorage; } catch { return null; } })();
  const load = () => { try { return JSON.parse(LS.getItem('lux-volumes') || '{}'); } catch { return {}; } };
  const save = p => { try { LS.setItem('lux-volumes', JSON.stringify(p)); } catch {} };
  const find = (req, tag) => { for (const id in req.m) { const src = String(req.m[id]); if (src.includes(tag)) return req(id).A; } return null; };
  // Fluxer's stores can't be patched (their methods are locked). Lux only acts on events:
  // when someone joins or starts a stream it puts back their volume, and when you move a
  // slider it saves it. Nothing runs on a timer during a call.
  const sync = (pv, sa) => {
    const e = window._mediaEngineFacade ?? window._mediaEngine;
    const room = e && e.room;
    if (!room || !room.remoteParticipants || !e.connectionId) return;
    const gi = e.guildId === '@me' ? null : e.guildId, ch = e.channelId;
    const keyOf = c => ch && gi ? gi + ':' + ch + ':' + c : ch ? 'dm:' + ch + ':' + c : 'stream:' + c;
    const mine = (pv.connectionVolumesByLocalConnectionId || {})[e.connectionId] || {};
    const p = load(); p.user = p.user || {}; p.stream = p.stream || {};
    const seen = state[e.connectionId] = state[e.connectionId] || { user: {}, stream: {} };
    let changed = false, restored = false;
    room.remoteParticipants.forEach(part => {
      const m = String(part.identity || '').match(/^user_(\\d+)_(.+)$/);
      if (!m) return;
      const u = m[1], c = m[2], key = keyOf(c);
      const cv = mine[c], se = sa.entries && sa.entries[key];
      const streaming = [...(part.trackPublications ? part.trackPublications.values() : [])].some(t => t.source === 'screen_share');
      if (!seen.user[c]) {
        seen.user[c] = true;
        if (cv == null && p.user[u] != null) { pv.setConnectionVolume(c, p.user[u]); restored = true; }
      } else if (cv != null && p.user[u] !== cv) { p.user[u] = cv; changed = true; }
      if (streaming && !seen.stream[c]) {
        seen.stream[c] = true;
        const st = p.stream[u];
        if (!se && st) { if (st.volume != null) sa.setVolume(key, st.volume); if (st.muted) sa.setMuted(key, true); restored = true; }
      } else if (seen.stream[c] && se && (!p.stream[u] || p.stream[u].volume !== se.volume || !!p.stream[u].muted !== !!se.muted)) {
        p.stream[u] = { volume: se.volume, muted: !!se.muted }; changed = true;
      }
    });
    if (changed) save(p);
    if (restored) try { pv.applySettingsToRoom(room); } catch {}
  };
  const state = {};
  const setup = () => {
    let req; try { self.rspackChunkfluxer_app.push([[Symbol()], {}, r => { req = r; }]); } catch { return false; }
    if (!req || !req.m) return false;
    const pv = find(req, '"ParticipantVolume",["volumes"');
    const sa = find(req, '"StreamAudioPrefs",["entries"');
    if (!pv || !sa) return false;
    let soon = 0;
    const later = ms => { clearTimeout(soon); soon = setTimeout(() => { try { sync(pv, sa); } catch (e) { console.warn('lux: volume memory', e && e.message); } }, ms); };
    // Someone joins or starts streaming: put their volume back.
    let hooked = null;
    const hook = () => {
      const e = window._mediaEngineFacade ?? window._mediaEngine;
      const room = e && e.room;
      if (!room || room === hooked || !room.on) return;
      hooked = room;
      for (const ev of ['participantConnected', 'trackPublished', 'trackSubscribed']) room.on(ev, () => later(300));
      later(300);
    };
    // You move a volume slider or click mute: save it.
    for (const ev of ['change', 'pointerup', 'keyup']) document.addEventListener(ev, () => { hook(); later(400); }, true);
    // Joining a call: one cheap look per few seconds for a new call (no work while in one).
    setInterval(hook, 3000);
    console.log('lux: per-person volumes ready');
    return true;
  };
  const t = setInterval(() => { if (setup()) clearInterval(t); }, 2000);
  setTimeout(() => clearInterval(t), 120000);
})()`);

