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
contextBridge.exposeInMainWorld('luxPlugins', (action, arg) => ipcRenderer.invoke('lux-plugins', action, arg));
// Hotkeys from KDE: press Fluxer's own mute / deafen button.
ipcRenderer.on('lux-hotkey', (e, key) => {
  const re = key === 'mute' ? /microphone/i : /deafen/i;
  const b = [...document.querySelectorAll('[class*="userAreaWrapper___"] button[aria-label]')]
    .find(x => re.test(x.getAttribute('aria-label')));
  if (b) b.click();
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

  [id^="lux-item-"].lux-on { background: var(--background-modifier-selected); color: var(--text-primary); }
  #lux-themes-panel { position: absolute; inset: 0; z-index: 50; overflow-y: auto; padding: 32px 40px 60px;
    background: var(--background-primary); color: var(--text-primary); font-family: var(--font-sans, sans-serif); }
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

  function drawThemes(panel) {
    if (!state) { panel.innerHTML = '<p class="lux-sub">Loading…</p>'; return; }
    const tb = state.hideTitleBar !== state.titleBarNow;
    panel.innerHTML = `
      <h1>Lux Themes</h1>
      <p class="lux-sub">Switch on as many as you like: they stack in the order you turn them on (#1 at the bottom).
      Quick CSS always goes on top.</p>
      <h2>Themes</h2>
      <div class="lux-grid">${state.themes.map(t => `
        <div class="lux-card ${t.position ? 'on' : ''}">
          <div class="top"><span class="name">${esc(t.name)}</span>
            ${t.position ? `<span class="order">#${t.position}</span>` : ''}
            <button class="lux-switch ${t.position ? 'on' : ''}" data-theme="${esc(t.id)}" aria-label="Toggle ${esc(t.name)}"></button></div>
          <div class="desc">${esc(t.description)}</div>
          ${t.slider === 'opacity' && t.position ? `<label class="lux-slider">Solid
            <input type="range" min="30" max="100" step="1" value="${Math.round(state.opacity * 100)}" data-opacity>
            <span>${Math.round(state.opacity * 100)}%</span></label>` : ''}
          <div class="meta">${esc(t.credit || ('by ' + t.author))}${t.license ? ' · ' + esc(t.license) : ''}${t.source === 'user' ? ' · your file' : ''}</div>
        </div>`).join('')}
      </div>
      <h2>Wallpaper</h2>
      <div class="lux-row"><span class="grow">${state.wallpaper === 'builtin:golden-island.jpg' ? 'Golden island (built-in)' : state.wallpaper ? esc(state.wallpaper) : 'None'}
        <br><span class="lux-sub" style="font-size:12px">Shown behind see-through themes (Midnight, ClearVision, Frosted Glass).</span></span>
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
      else if (b.dataset.act === 'titlebar') state = await window.luxThemes('titlebar', !b.classList.contains('on'));
      else if (b.dataset.act) { const r = await window.luxThemes(b.dataset.act); if (r) state = r; }
      render(panel);
    };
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
      <h2>Silent typing</h2>
      ${row('Hide that I\'m typing', 'Friends won\'t see "… is typing" under your name. You still see when they type.', sw('silentTyping', plug.silentTyping, 'Silent typing'))}
      <h2>Translate</h2>
      ${row('Translate button', 'Hover a message and click Translate to read it in English. Uses Google Translate; only the message you click is sent.', sw('translate', plug.translate, 'Translate'))}
      <h2>Exact volume</h2>
      ${row('Type a volume', 'Adds a % box next to volume sliders, e.g. when you right-click someone in a call. Type 0 to 200 and press Enter.', sw('volumeBox', plug.volumeBox, 'Exact volume'))}
      <h2>Follow system audio</h2>
      ${row('Use the system mic and speakers', 'Calls switch to earbuds or a headset as soon as they connect, without rejoining. Turn off to use the device picked in Voice & Video.', sw('followDevice', plug.followDevice, 'Follow system audio'))}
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
      if (Number(r.max) < 150 || r.nextElementSibling?.classList.contains('lux-vol')) continue;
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
      r.addEventListener('input', () => { if (document.activeElement !== box) box.value = Math.round(r.value); });
      r.after(box);
    }
  }
  let volQueued = false;
  new MutationObserver(() => {
    if (volQueued) return;
    volQueued = true;
    requestAnimationFrame(() => { volQueued = false; addVolumeBoxes(); });
  }).observe(document.documentElement, { childList: true, subtree: true });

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
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      if (document.body) titlebar();
      addTab();
      if (open && !document.getElementById('lux-themes-panel')) place();
    });
  }).observe(document.documentElement, { childList: true, subtree: true });
}


// Screen share: take video from the screen picker and audio from the "Lux Share Audio"
// mic, which carries every app's sound except Lux's (see shareaudio.js).
webFrame.executeJavaScript(`(() => {
  const md = MediaDevices.prototype;
  const origDisplay = md.getDisplayMedia;
  md.getDisplayMedia = async function (constraints = {}) {
    console.warn('lux-share: getDisplayMedia', JSON.stringify(constraints));
    const stream = await origDisplay.call(this, { ...constraints, audio: false });
    if (!constraints.audio) return stream;
    const started = await window.luxShareAudio(true);
    console.warn('lux-share: virtual mic started', started);
    if (!started) return stream;
    let mic = null;
    for (let i = 0; i < 10 && !mic; i++) {
      const devs = await navigator.mediaDevices.enumerateDevices();
      mic = devs.find(d => d.kind === 'audioinput' && /^lux/i.test(d.label));
      if (!mic) await new Promise(r => setTimeout(r, 300));
    }
    console.warn('lux-share: mic', mic ? mic.label : 'NOT FOUND');
    if (!mic) { window.luxShareAudio(false); return stream; }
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
