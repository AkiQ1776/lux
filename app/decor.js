// Runs inside Fluxer's page (injected by main.js). Draws the active church-year theme's
// symbol as a small picture you can drag anywhere and click: Advent candles burn for the
// Sundays that have come, Tenebrae candles go out one by one on Good Friday, the stone rolls
// from the tomb at Easter, and so on. Where you drop it is remembered per theme.
(() => {
  if (window.__luxDecor) return;
  window.__luxDecor = true;
  const NS = 'http://www.w3.org/2000/svg';
  let host = null, cur = '', info = {}, saved = {};

  const css = `
  #lux-decor { position: fixed; z-index: 2147483000; width: var(--w); touch-action: none; cursor: grab;
    filter: drop-shadow(0 6px 14px #0008); opacity: .9; transition: opacity .2s; user-select: none; }
  #lux-decor:hover { opacity: 1; }
  #lux-decor.drag { cursor: grabbing; transition: none; }
  #lux-decor svg { width: 100%; height: auto; display: block; overflow: visible; }
  #lux-decor [data-hit] { cursor: pointer; }
  #lux-decor .say { position: absolute; left: 50%; bottom: 100%; transform: translate(-50%, 4px); white-space: nowrap;
    padding: 5px 11px; border-radius: 999px; font: 600 12px/1.3 system-ui, sans-serif; color: #fff;
    background: #000a; backdrop-filter: blur(14px); opacity: 0; transition: opacity .25s, transform .25s; pointer-events: none; }
  #lux-decor .say.on { opacity: 1; transform: translate(-50%, -6px); }
  #lux-decor .flame { transform-box: fill-box; transform-origin: 50% 100%; animation: lux-flick 1.6s ease-in-out 8 alternate; }
  #lux-decor .out .flame, #lux-decor .out .glow { opacity: 0; animation: none; }
  #lux-decor .flame, #lux-decor .glow { transition: opacity .35s; }
  #lux-decor .coffin .lid { transition: transform .5s ease, opacity .5s; transform-box: fill-box; transform-origin: 100% 100%; }
  #lux-decor .coffin:not(.out) .lid { transform: rotate(28deg) translate(10px, 4px); opacity: .9; }
  #lux-decor .coffin .flame { animation: none; }
  #lux-decor .smoke { opacity: 0; }
  #lux-decor .snuffed .smoke { animation: lux-smoke 1.6s ease-out; }
  @keyframes lux-flick { 0% { transform: scale(1, 1) } 50% { transform: scale(.92, 1.08) } 100% { transform: scale(1.04, .95) } }
  @keyframes lux-smoke { 0% { opacity: .7; transform: translateY(0) } 100% { opacity: 0; transform: translateY(-14px) } }
  @keyframes lux-twinkle { 50% { opacity: .35 } }
  @keyframes lux-wave { 25% { transform: rotate(-8deg) } 75% { transform: rotate(6deg) } }
  @keyframes lux-shake { 20%, 60% { transform: translateX(-3px) } 40%, 80% { transform: translateX(3px) } }
  @keyframes lux-bob { 50% { transform: translateY(-4px) } }
  #lux-decor .twinkle { animation: lux-twinkle 1.8s ease-in-out 6; }
  #lux-decor .wave { transform-box: fill-box; transform-origin: 50% 100%; animation: lux-wave 1s ease-in-out 2; }
  #lux-decor.shake { animation: lux-shake .5s 3; }
  #lux-decor .bob { animation: lux-bob 3s ease-in-out 4; }
  /* Moving symbols settle after a few seconds (a nonstop animation keeps the GPU busy); hovering wakes them. */
  #lux-decor:hover .flame, #lux-decor:hover .twinkle, #lux-decor:hover .bob { animation-iteration-count: infinite; }
  #lux-decor .move { transition: transform 1s cubic-bezier(.3,.7,.2,1), opacity .6s; }
  @media (prefers-reduced-motion: reduce) { #lux-decor *, #lux-decor { animation: none !important; transition: none !important; } }`;

  // A candle: wax, wick, a flickering flame with a glow, and smoke for when it goes out.
  const candle = (x, base, h, wax, i, w = 9) => `<g data-hit="${i}" class="candle">
    <ellipse class="glow" cx="${x}" cy="${base - h - 6}" rx="13" ry="15" fill="url(#lux-glow)"/>
    <rect x="${x - w / 2}" y="${base - h}" width="${w}" height="${h}" rx="2.5" fill="${wax}"/>
    <rect x="${x - w / 2}" y="${base - h}" width="${w / 3}" height="${h}" rx="1.5" fill="#fff" opacity=".18"/>
    <line x1="${x}" y1="${base - h}" x2="${x}" y2="${base - h - 3}" stroke="#2a2018" stroke-width="1.1"/>
    <path class="flame" d="M${x} ${base - h - 14} C${x + 4} ${base - h - 8} ${x + 3.5} ${base - h - 3} ${x} ${base - h - 2.5} C${x - 3.5} ${base - h - 3} ${x - 4} ${base - h - 8} ${x} ${base - h - 14} z" fill="url(#lux-fire)"/>
    <path class="smoke" d="M${x} ${base - h - 4} q-2 -4 0 -7 q2 -3 0 -6" stroke="#bbb" stroke-width="1.2" fill="none"/>
    <rect x="${x - 9}" y="${base - h - 18}" width="18" height="${h + 18}" fill="transparent"/></g>`;
  const defs = `<defs>
    <radialGradient id="lux-glow"><stop offset="0" stop-color="#ffd98a" stop-opacity=".75"/><stop offset="1" stop-color="#ffb347" stop-opacity="0"/></radialGradient>
    <linearGradient id="lux-fire" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="#fff4c2"/><stop offset=".45" stop-color="#ffc24a"/><stop offset="1" stop-color="#ff7a1a"/></linearGradient>
    <radialGradient id="lux-sun"><stop offset="0" stop-color="#fff1b8"/><stop offset=".5" stop-color="#f2c45a" stop-opacity=".55"/><stop offset="1" stop-color="#f2c45a" stop-opacity="0"/></radialGradient></defs>`;
  const svg = (vb, body) => `<svg xmlns="${NS}" viewBox="${vb}">${defs}${body}</svg>`;
  const setLit = (g, on, smoke) => { g.classList.toggle('out', !on); if (!on && smoke) { g.classList.remove('snuffed'); void g.getBBox(); g.classList.add('snuffed'); } };

  // Each symbol: width, picture, and how it reacts. hand = what was changed by hand today.
  const SYMBOLS = {
    advent: { w: 170, tip: 'Advent wreath: a candle more each Sunday. Click a candle to light or snuff it.',
      draw: () => svg('0 0 170 120', `
        <ellipse cx="85" cy="102" rx="74" ry="14" fill="#1d4a2c"/>
        ${[...Array(26)].map((_, k) => { const a = k / 26 * Math.PI * 2; return `<ellipse cx="${85 + Math.cos(a) * 66}" cy="${101 + Math.sin(a) * 11}" rx="11" ry="5" transform="rotate(${a * 57 + 30} ${85 + Math.cos(a) * 66} ${101 + Math.sin(a) * 11})" fill="${k % 2 ? '#2f7a45' : '#3b8f53'}"/>`; }).join('')}
        ${[[30, 1], [58, 2], [112, 3], [140, 4]].map(([x, n]) => `<circle cx="${x + 11}" cy="104" r="2.6" fill="#c8424a"/>`).join('')}
        ${candle(85, 96, 54, '#f4efe2', 4, 11)}
        ${candle(26, 102, 40, '#3f62b8', 0)}${candle(55, 99, 42, '#3f62b8', 1)}${candle(115, 99, 42, '#3f62b8', 2)}${candle(144, 102, 40, '#3f62b8', 3)}`),
      // LCMS Advent blue; the centre is the Christ candle, lit from Christmas Eve.
      auto: () => [0, 1, 2, 3].map(i => i < info.adventCandles).concat(!!info.christEve),
      apply(root, v) { root.querySelectorAll('.candle').forEach(g => setLit(g, v[+g.dataset.hit])); },
      click(root, i, v, say) { v[i] = !v[i]; setLit(root.querySelector(`[data-hit="${i}"]`), v[i], true);
        if (v[i]) say(['First Sunday: Hope', 'Second Sunday: Peace', 'Third Sunday: Joy', 'Fourth Sunday: Love', 'Christ, the Light of the world'][i]); return v; } },

    christmas: { w: 120, tip: 'Click the star to switch the tree lights.',
      draw: () => svg('0 0 100 130', `<rect x="44" y="108" width="12" height="16" rx="2" fill="#5a3a22"/>
        <polygon points="50,30 22,72 78,72" fill="#1f6b3d"/><polygon points="50,48 14,94 86,94" fill="#1a5c34"/><polygon points="50,66 6,114 94,114" fill="#164f2d"/>
        <path d="M30 66 Q50 74 70 62 M22 90 Q50 100 78 86 M14 110 Q50 120 86 106" stroke="#e3b35c" stroke-width="1.6" fill="none" opacity=".8"/>
        <g class="lights">${[[40, 68, '#c8424a'], [62, 64, '#e3b35c'], [32, 92, '#e3b35c'], [56, 96, '#c8424a'], [72, 88, '#7fb0d8'], [24, 111, '#c8424a'], [46, 116, '#7fb0d8'], [70, 112, '#e3b35c']]
          .map(([x, y, c], k) => `<circle class="twinkle" style="animation-delay:${k * .37}s" cx="${x}" cy="${y}" r="3.3" fill="${c}"/>`).join('')}</g>
        <g data-hit="star"><circle class="glow" cx="50" cy="28" r="16" fill="url(#lux-glow)"/>
        <polygon points="50,14 54,25 66,25 56,32 60,44 50,36 40,44 44,32 34,25 46,25" fill="#f0d283"/></g>`),
      auto: () => true,
      apply(root, on) { root.querySelector('.lights').style.opacity = on ? 1 : .25; root.querySelector('.lights').querySelectorAll('circle').forEach(c => c.classList.toggle('twinkle', on)); },
      click(root, i, on, say) { on = !on; this.apply(root, on); if (on) say('Glory to God in the highest!'); return on; } },

    epiphany: { w: 140, tip: 'The star of Bethlehem. Click it.',
      draw: () => svg('0 0 140 120', `<g data-hit="star"><g class="rays move" style="transform-origin:70px 30px">
        ${[...Array(12)].map((_, k) => `<line x1="70" y1="30" x2="${70 + Math.cos(k * Math.PI / 6) * 34}" y2="${30 + Math.sin(k * Math.PI / 6) * 34}" stroke="#f0d283" stroke-width="1.3" opacity=".5"/>`).join('')}</g>
        <circle class="glow" cx="70" cy="30" r="22" fill="url(#lux-sun)"/>
        <polygon points="70,8 75,25 92,30 75,35 70,52 65,35 48,30 65,25" fill="#fff3c4"/></g>
        <path d="M70 52 L70 78" stroke="#f0d283" stroke-width="1" stroke-dasharray="2 4" opacity=".6"/>
        ${[[30, '#e0b84f', 'Gold, for a King'], [70, '#c9c3b6', 'Frankincense, for God'], [110, '#a8743f', 'Myrrh, for His death']].map(([x, c, t], k) =>
          `<g data-hit="g${k}" data-say="${t}"><path d="M${x - 16} 112 L${x - 16} 94 L${x - 8} 102 L${x} 88 L${x + 8} 102 L${x + 16} 94 L${x + 16} 112 z" fill="${c}"/>
          <circle cx="${x}" cy="88" r="2.4" fill="#c8424a"/><rect x="${x - 16}" y="108" width="32" height="4" fill="#0003"/></g>`).join('')}`),
      auto: () => false,
      apply(root, on) { root.querySelector('.rays').style.transform = `scale(${on ? 1.5 : 1}) rotate(${on ? 15 : 0}deg)`; },
      click(root, i, on, say, el) { if (i !== 'star') { say(el.dataset.say); return on; } on = !on; this.apply(root, on); if (on) say('We saw His star when it rose'); return on; } },

    // St. Patrick is said to have taught the Trinity with the three-leafed shamrock.
    'st-patrick': { w: 120, tip: 'Click a leaf of the shamrock.',
      draw: () => svg('0 0 120 130', `<path data-hit="3" d="M60 70 Q62 100 80 124" stroke="#2e7a3e" stroke-width="5" fill="none" stroke-linecap="round"/>
        ${[[-90, 0], [30, 1], [150, 2]].map(([r, k]) => `<g data-hit="${k}" class="leaf" transform="rotate(${r + 90} 60 66)">
          <path d="M60 66 C40 54 30 30 44 20 C52 14 60 22 60 30 C60 22 68 14 76 20 C90 30 80 54 60 66 z" fill="#3fae5a" stroke="#2a7a3c" stroke-width="2"/>
          <path d="M60 64 L60 32" stroke="#9fdcaa" stroke-width="1.5" opacity=".6"/></g>`).join('')}
        <circle cx="60" cy="66" r="4" fill="#2e7a3e"/>`),
      auto: () => -1,
      apply(root, k) { root.querySelectorAll('.leaf path:first-child').forEach((p, i) => p.setAttribute('fill', k === i || k === 3 ? '#7fd88f' : '#3fae5a')); },
      click(root, i, k, say) { k = +i; this.apply(root, k);
        say(['God the Father', 'God the Son', 'God the Holy Spirit', 'I bind unto myself today the strong Name of the Trinity'][k]); return k; } },

    lent: { w: 100, tip: 'Click to count the days of Lent.',
      draw: () => svg('0 0 100 140', `<g data-hit="cross"><rect x="44" y="8" width="12" height="124" rx="2" fill="#6b4a2f"/><rect x="18" y="32" width="64" height="11" rx="2" fill="#7a5636"/>
        <path d="M18 40 Q50 64 82 40 L76 84 Q66 70 62 86 L58 52 Q50 58 42 52 L38 86 Q34 70 24 84 z" fill="#b9a785"/>
        <path d="M18 40 Q50 64 82 40" stroke="#d6c7a6" stroke-width="2" fill="none"/></g>`),
      auto: () => 0, apply() {},
      click(root, i, v, say) { say(info.lentDay ? `Day ${info.lentDay} of the forty days of Lent` : 'Lent: forty days before Easter'); return v; } },

    'palm-sunday': { w: 120, tip: 'Click the palms.',
      draw: () => svg('0 0 120 130', `<g data-hit="palms">${[[-24, '#5f9a45'], [24, '#4c8a39']].map(([r, c]) => `<g transform="rotate(${r} 60 125)"><g class="leaf">
        <path d="M60 125 Q58 70 60 12" stroke="#3c6a2a" stroke-width="3" fill="none"/>
        ${[...Array(10)].map((_, k) => { const y = 24 + k * 9; return `<path d="M60 ${y} q-${22 - k} 6 -${30 - k * 2} 16 M60 ${y} q${22 - k} 6 ${30 - k * 2} 16" stroke="${c}" stroke-width="3.2" fill="none" stroke-linecap="round"/>`; }).join('')}</g></g>`).join('')}</g>`),
      auto: () => 0, apply() {},
      click(root, i, v, say) { root.querySelectorAll('.leaf').forEach(l => { l.classList.remove('wave'); void l.getBBox(); l.classList.add('wave'); }); say('Hosanna to the Son of David!'); return v; } },

    // Tenebrae: candles are put out one by one, the Christ candle is carried away, a loud noise
    // (the strepitus) marks His death, and the Christ candle returns: the Light is not overcome.
    'good-friday': { w: 190, tip: 'Tenebrae: click to put out the candles one by one.',
      draw: () => svg('0 0 190 120', `<path d="M14 104 L95 40 L176 104" stroke="#3a3030" stroke-width="6" fill="none" stroke-linejoin="round"/>
        <rect x="88" y="104" width="14" height="12" fill="#3a3030"/><rect x="60" y="112" width="70" height="6" rx="2" fill="#2c2424"/>
        ${[22, 44, 66, 124, 146, 168].map((x, k) => candle(x, 104 - (k < 3 ? (x - 14) : (176 - x)) * 64 / 81 + 2, 22, '#e9e2d0', k, 7)).join('')}
        <g class="christ move">${candle(95, 44, 30, '#f8f4e8', 6, 9)}</g>`),
      // Good Friday starts with all lit; Holy Saturday is dark.
      auto: () => info.holySaturday ? 7 : 0,
      apply(root, n) { root.querySelectorAll('.candle').forEach(g => { const k = +g.dataset.hit; setLit(g, k === 6 ? true : k < 6 - Math.min(n, 6)); });
        const c = root.querySelector('.christ'); c.style.opacity = n === 7 ? 0 : 1; c.style.transform = n === 7 ? 'translateY(30px)' : ''; },
      click(root, i, n, say, el, host) { n = (n + 1) % 9;
        if (n === 8) n = 0;
        this.apply(root, n);
        if (n > 0 && n <= 6) setLit(root.querySelector(`[data-hit="${6 - n}"]`), false, true);
        if (n === 6) say('The Light of the world is hidden');
        if (n === 7) { host.classList.add('shake'); setTimeout(() => host.classList.remove('shake'), 1600); say('It is finished.'); }
        if (n === 0) say('The light shines in the darkness'); return n; } },

    easter: { w: 160, tip: 'Click the stone.',
      draw: () => svg('0 0 160 120', `<circle cx="120" cy="34" r="26" fill="url(#lux-sun)"/>
        <path d="M6 112 Q20 40 70 36 Q120 40 132 112 z" fill="#6d6459"/><path d="M40 112 Q42 66 70 64 Q98 66 100 112 z" fill="#1a1512"/>
        <g data-hit="stone" class="stone move" style="transform-box:fill-box;transform-origin:center"><circle cx="70" cy="88" r="27" fill="#8c8378"/><circle cx="70" cy="88" r="27" fill="none" stroke="#6f675d" stroke-width="3"/><path d="M56 78 q10 -6 22 2" stroke="#6f675d" stroke-width="2" fill="none"/></g>
        <g transform="translate(140 74)"><path d="M0 40 V0" stroke="#4c8a39" stroke-width="2.5"/><path d="M0 4 l-9 -14 q9 4 9 10 q0 -6 9 -10 z" fill="#fbf8ef"/><path d="M0 4 q-2 -10 0 -16 q2 6 0 16" fill="#f0e6c8"/><path d="M0 28 q-12 -4 -14 -14 q10 4 14 12" fill="#5f9a45"/></g>`),
      auto: () => true,
      apply(root, open) { root.querySelector('.stone').style.transform = open ? 'translateX(-50px) rotate(-240deg)' : ''; },
      click(root, i, open, say) { open = !open; this.apply(root, open); if (open) say('He is risen! He is risen indeed. Alleluia!'); return open; } },

    ascension: { w: 150, tip: 'Click the clouds.',
      draw: () => svg('0 0 150 110', `<g data-hit="sky"><circle cx="75" cy="40" r="40" fill="url(#lux-sun)"/>
        ${[...Array(9)].map((_, k) => `<line x1="75" y1="40" x2="${75 + Math.cos(Math.PI + k * Math.PI / 8) * 70}" y2="${40 + Math.sin(Math.PI + k * Math.PI / 8) * 70}" stroke="#f3dc95" stroke-width="2" opacity=".35"/>`).join('')}
        <g class="cl move"><path d="M8 84 q0 -18 18 -16 q6 -16 24 -10 q12 -8 22 4 q14 0 14 14 q0 12 -14 12 h-52 q-12 0 -12 -4z" fill="#dfe8f2"/></g>
        <g class="cr move"><path d="M66 88 q2 -16 18 -14 q8 -14 24 -6 q14 -6 22 8 q14 2 12 14 q-2 8 -14 8 h-52 q-10 0 -10 -10z" fill="#c9d7e6"/></g></g>`),
      auto: () => false,
      apply(root, open) { root.querySelector('.cl').style.transform = open ? 'translateX(-28px)' : ''; root.querySelector('.cr').style.transform = open ? 'translateX(28px)' : ''; },
      click(root, i, open, say) { open = !open; this.apply(root, open); if (open) say('He ascended into heaven'); return open; } },

    pentecost: { w: 130, tip: 'Click the dove.',
      draw: () => svg('0 0 130 124', `<g data-hit="dove"><g class="bob"><path d="M65 50 C40 30 18 34 6 22 C22 52 44 58 60 62 z" fill="#f6f2ea"/><path d="M65 50 C90 30 112 34 124 22 C108 52 86 58 70 62 z" fill="#ece6da"/>
        <ellipse cx="65" cy="60" rx="9" ry="16" fill="#fbf8f2"/><circle cx="65" cy="78" r="6" fill="#fbf8f2"/><path d="M65 84 l-3 4 h6 z" fill="#d79a4a"/><path d="M58 44 q7 -12 14 0" fill="#fbf8f2"/></g>
        ${[[34, 112], [65, 118], [96, 112]].map(([x, y]) => `<ellipse class="glow" cx="${x}" cy="${y - 12}" rx="14" ry="16" fill="url(#lux-glow)"/><path class="flame tongue" d="M${x} ${y - 28} C${x + 9} ${y - 16} ${x + 8} ${y - 4} ${x} ${y} C${x - 8} ${y - 4} ${x - 9} ${y - 16} ${x} ${y - 28} z" fill="url(#lux-fire)"/>`).join('')}</g>`),
      auto: () => true,
      apply() {},
      click(root, i, on, say) { root.querySelectorAll('.tongue').forEach(f => { f.style.transition = 'transform .3s'; f.style.transform = 'scale(1.6)'; setTimeout(() => (f.style.transform = ''), 700); }); say('Come, Holy Spirit'); return on; } },

    // The Shield of the Trinity: each Person is God; the Father is not the Son, and so on.
    trinity: { w: 170, tip: 'Shield of the Trinity. Point at a Person.',
      draw: () => { const P = { Pater: [30, 26], Filius: [140, 26], 'Spiritus Sanctus': [85, 128], Deus: [85, 64] };
        const line = (a, b, cls) => `<line class="${cls}" x1="${P[a][0]}" y1="${P[a][1]}" x2="${P[b][0]}" y2="${P[b][1]}" stroke="#e2c174" stroke-width="3" opacity=".75"/>`;
        const word = (a, b, t, cls) => { const x = (P[a][0] + P[b][0]) / 2, y = (P[a][1] + P[b][1]) / 2; return `<text class="${cls}" x="${x}" y="${y + 3}" text-anchor="middle" font-size="8" font-style="italic" fill="#f3e6bf" stroke="#1d1a14" stroke-width="3" paint-order="stroke">${t}</text>`; };
        const ps = ['Pater', 'Filius', 'Spiritus Sanctus'];
        return svg('0 0 170 150', `<path d="M30 26 L140 26 L85 128 z" fill="#1d1a14" opacity=".55"/>
          ${ps.map((a, k) => line(a, ps[(k + 1) % 3], `e e${k} e${(k + 1) % 3}`)).join('')}${ps.map((a, k) => line(a, 'Deus', `s s${k}`)).join('')}
          ${ps.map((a, k) => word(a, ps[(k + 1) % 3], 'non est', `e e${k} e${(k + 1) % 3}`)).join('')}${ps.map((a, k) => word(a, 'Deus', 'est', `s s${k}`)).join('')}
          ${Object.entries(P).map(([n, [x, y]], k) => `<g data-hit="${k}"><circle cx="${x}" cy="${y}" r="${n === 'Deus' ? 17 : 21}" fill="#f3e6bf" stroke="#bf9d4c" stroke-width="3"/>
            <text x="${x}" y="${y + 3}" text-anchor="middle" font-size="${n.length > 6 ? 6.4 : 8.5}" font-weight="700" fill="#3a2f16">${n === 'Spiritus Sanctus' ? '<tspan x="' + x + '" dy="-4">Spiritus</tspan><tspan x="' + x + '" dy="9">Sanctus</tspan>' : n}</text></g>`).join('')}`); },
      auto: () => -1,
      apply(root, k) { root.querySelectorAll('.e,.s').forEach(l => (l.style.opacity = k < 0 || k === 3 ? '' : (l.classList.contains('s' + k) || l.classList.contains('e' + k) ? 1 : .15))); },
      click(root, i, k, say) { k = +i; this.apply(root, k);
        say(['The Father is God, and is not the Son or the Spirit', 'The Son is God, and is not the Father or the Spirit', 'The Spirit is God, and is not the Father or the Son', 'One God in three Persons. Holy, holy, holy!'][k]); return k; } },

    // Luther's seal: a black cross in a red heart, on a white rose, in a sky-blue field, ringed in gold.
    reformation: { w: 130, tip: "Luther's rose. Click it.",
      draw: () => svg('0 0 130 130', `<g data-hit="rose" class="move" style="transform-origin:65px 65px"><circle cx="65" cy="65" r="60" fill="#d8b04a"/><circle cx="65" cy="65" r="54" fill="#5d8fd0"/>
        ${[...Array(5)].map((_, k) => `<ellipse cx="65" cy="33" rx="18" ry="22" transform="rotate(${k * 72} 65 65)" fill="#fbf8f2" stroke="#d9d2c2"/>`).join('')}
        <circle cx="65" cy="65" r="26" fill="#fbf8f2"/>
        <path d="M65 88 C40 70 40 50 54 48 C60 47 64 52 65 55 C66 52 70 47 76 48 C90 50 90 70 65 88 z" fill="#c8424a"/>
        <path d="M65 52 V80 M56 62 H74" stroke="#1a1a1a" stroke-width="4.5"/></g>`),
      auto: () => 0, apply(root, k) { root.querySelector('[data-hit="rose"]').style.transform = `rotate(${k * 72}deg)`; },
      click(root, i, k, say) { k = (k + 1) % 5; this.apply(root, k);
        say(['Sola gratia: by grace alone', 'Sola fide: through faith alone', 'Sola Scriptura: Scripture alone', 'Solus Christus: Christ alone', 'Soli Deo gloria: to God alone the glory'][k]); return k; } },

    // All Saints: the faithful departed are remembered, often with a candle for each name.
    'all-saints': { w: 170, tip: 'Light a candle for someone who died in the faith.',
      draw: () => svg('0 0 170 120', `<ellipse cx="85" cy="22" rx="30" ry="8" fill="none" stroke="#ebd49a" stroke-width="4" opacity=".85"/>
        <rect x="8" y="104" width="154" height="8" rx="3" fill="#3a3122"/>${[20, 42, 64, 86, 108, 130, 152].map((x, k) => candle(x, 104, 26 + (k % 2) * 8, '#f4efe2', k, 8)).join('')}`),
      auto: () => [false, false, false, false, false, false, false],
      apply(root, v) { root.querySelectorAll('.candle').forEach(g => setLit(g, v[+g.dataset.hit])); },
      click(root, i, v, say) { v[i] = !v[i]; setLit(root.querySelector(`[data-hit="${i}"]`), v[i], true); if (v[i]) say('For all the saints who from their labours rest'); return v; } },

    halloween: { w: 210, tip: 'Click a jack-o\u2019-lantern, or the coffin if you dare.',
      draw: () => { const coffin = (x, y, i) => `<g data-hit="${i}" class="candle coffin" transform="translate(${x} ${y})">
          <path d="M-11 -34 L11 -34 L17 -18 L11 34 L-11 34 L-17 -18 z" fill="#2a1a14" stroke="#120c0a" stroke-width="1.5"/>
          <g class="glow"><path d="M-8 -30 L8 -30 L13 -18 L8 30 L-8 30 L-13 -18 z" fill="#6e0a10"/><ellipse cx="0" cy="-18" rx="6" ry="7" fill="#d8cfc4"/><path d="M-6 -12 Q0 -6 6 -12 L6 22 L-6 22 z" fill="#1a1414"/><path d="M-9 -10 L0 -4 L9 -10 L7 -2 L0 2 L-7 -2 z" fill="#8a0d14"/></g>
          <g class="flame"><circle cx="-2.5" cy="-19" r="1.2" fill="#ff2a2a"/><circle cx="2.5" cy="-19" r="1.2" fill="#ff2a2a"/><path d="M-1.6 -14 l0.6 2.4 l0.6 -2.4 M1 -14 l0.6 2.4 l0.6 -2.4" stroke="#fff" stroke-width="0.6"/></g>
          <g class="lid"><path d="M-11 -34 L11 -34 L17 -18 L11 34 L-11 34 L-17 -18 z" fill="#3a2419"/><path d="M0 -24 V6 M-8 -14 H8" stroke="#8a6a3a" stroke-width="3" stroke-linecap="round"/></g></g>`;
        const jack = (x, y, s, i) => `<g data-hit="${i}" class="candle" transform="translate(${x} ${y}) scale(${s})"><ellipse class="glow" cx="0" cy="0" rx="30" ry="26" fill="url(#lux-glow)"/>
          <rect x="-2" y="-24" width="4" height="7" rx="1" fill="#4a5a24"/><ellipse cx="-9" cy="0" rx="10" ry="16" fill="#c85f16"/><ellipse cx="9" cy="0" rx="10" ry="16" fill="#c85f16"/><ellipse cx="0" cy="0" rx="11" ry="17" fill="#e07a2b"/>
          <g class="flame"><polygon points="-10,-6 -4,-6 -7,-12" fill="#ffd27a"/><polygon points="4,-6 10,-6 7,-12" fill="#ffd27a"/><polygon points="-2,-1 2,-1 0,-5" fill="#ffd27a"/><path d="M-12 4 L-8 8 L-4 4 L0 9 L4 4 L8 8 L12 4 Q0 16 -12 4 z" fill="#ffd27a"/></g></g>`;
        return svg('0 0 210 100', `<path d="M0 92 Q40 84 85 90 T210 88 L210 100 L0 100 z" fill="#141414"/>${coffin(188, 56, 2)}<path d="M40 92 L40 40 Q40 22 60 22 Q80 22 80 40 L80 92 z" fill="#5a5a5a"/>
          <path d="M47 48 h26 M47 56 h20 M47 64 h24" stroke="#3a3a3a" stroke-width="3"/><path d="M6 92 L6 62 Q6 52 18 52 Q30 52 30 62 L30 92 z" fill="#454545"/>${jack(98, 80, .9, 0)}${jack(148, 84, .7, 1)}`); },
      auto: () => [true, true, false],
      apply(root, v) { root.querySelectorAll('.candle').forEach(g => setLit(g, v[+g.dataset.hit])); },
      click(root, i, v, say) { v[i] = !v[i]; this.apply(root, v); if (+i === 2 && v[i]) say('Good evening\u2026 I have been expecting you.'); return v; } },
  };

  function mount() {
    host && host.remove(); host = null;
    const S = SYMBOLS[cur];
    if (!S || !document.body) return;
    if (!document.getElementById('lux-decor-css')) {
      const st = document.createElement('style'); st.id = 'lux-decor-css'; st.textContent = css; document.head.appendChild(st);
    }
    host = document.createElement('div');
    host.id = 'lux-decor';
    host.title = S.tip + ' Drag to move it; double-click to put it back.';
    host.style.setProperty('--w', S.w + 'px');
    host.innerHTML = S.draw() + '<div class="say"></div>';
    const root = host.querySelector('svg');
    const hand = (saved.hand || {})[cur];
    let val = hand && hand.date === info.date ? hand.v : S.auto();
    S.apply(root, val);
    const place = () => {
      const p = (saved.pos || {})[cur], W = innerWidth - S.w - 8, H = innerHeight - host.offsetHeight - 8;
      host.style.left = Math.round(p ? p.x * W : W - 16) + 'px';
      host.style.top = Math.round(p ? p.y * H : H - 84) + 'px';
    };
    let sayT;
    const say = t => { const b = host.querySelector('.say'); b.textContent = t; b.classList.add('on'); clearTimeout(sayT); sayT = setTimeout(() => b.classList.remove('on'), 2600); };
    // Drag with a few pixels of slack, so a click still counts as a click.
    let start = null, moved = false;
    host.onpointerdown = e => { if (e.button) return; start = { x: e.clientX, y: e.clientY, l: host.offsetLeft, t: host.offsetTop }; moved = false; host.setPointerCapture(e.pointerId); };
    host.onpointermove = e => {
      if (!start) return;
      const dx = e.clientX - start.x, dy = e.clientY - start.y;
      if (!moved && Math.hypot(dx, dy) < 5) return;
      moved = true; host.classList.add('drag');
      host.style.left = Math.min(innerWidth - S.w - 8, Math.max(8, start.l + dx)) + 'px';
      host.style.top = Math.min(innerHeight - host.offsetHeight - 8, Math.max(8, start.t + dy)) + 'px';
    };
    host.onpointerup = async e => {
      if (!start) return;
      const wasDrag = moved; start = null; host.classList.remove('drag');
      if (wasDrag) {
        const pos = { x: host.offsetLeft / Math.max(1, innerWidth - S.w - 8), y: host.offsetTop / Math.max(1, innerHeight - host.offsetHeight - 8) };
        saved = await window.luxThemes('decor-save', { id: cur, pos }) || saved;
        return;
      }
      const hit = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-hit]');
      if (!hit || !host.contains(hit)) return;
      val = S.click(root, hit.dataset.hit, Array.isArray(val) ? [...val] : val, say, hit, host);
      saved = await window.luxThemes('decor-save', { id: cur, hand: { date: info.date, v: val } }) || saved;
    };
    host.ondblclick = async () => { saved = await window.luxThemes('decor-save', { id: cur, pos: null }) || saved; place(); };
    document.body.appendChild(host);
    place();
    window.onresize = place;
  }

  async function refresh() {
    const d = await window.luxThemes('decor').catch(() => null);
    if (!d) return;
    const changed = d.id !== cur || d.info.date !== info.date;
    cur = d.id; info = d.info; saved = d.state || {};
    if (changed || !host || !host.isConnected) mount();
  }
  window.luxDecorRefresh = refresh;
  const go = () => { refresh(); setInterval(refresh, 60000); };
  if (document.body) go(); else document.addEventListener('DOMContentLoaded', go, { once: true });
})();
