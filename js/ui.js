// All rendering + interaction. Plain DOM, re-rendered per state change.
import { Combat } from './combat.js';
import { cardDef, canUpgrade, needsTarget, describeCard, describeOps, keywordsFor, GLOSSARY, chordsOf, TERMS, chipify } from './cards.js';
import { playMusic, stopMusic, toggleMusic, musicEnabled } from './music.js';
import * as R from './run.js';
import { sfx, chord, setKey, toggleMute, isMuted, unlockAudio } from './audio.js';

let D = null;          // game data
let run = null;        // current run
let combat = null;     // current combat
const ui = { selected: null, drinkSlot: null, busy: false, fx: [], kind: null, deadShown: new Set(), preview: null, handSeen: new Set(), said: {} };
const TOUCH = window.matchMedia('(hover: none)').matches;

const app = () => document.getElementById('app');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const tip = html => `data-tip="${esc(html)}"`;

const NODE_INFO = {
  gig: { icon: '🎶', label: 'Gig', desc: 'A regular gig. Win over the crowd.' },
  elite: { icon: '⚔️', label: 'Cutting Contest', desc: 'A dangerous rival. Win a relic.' },
  event: { icon: '❓', label: 'Mystery', desc: 'Something unexpected.' },
  rest: { icon: '🎸', label: 'Jam Session', desc: 'Rest up or woodshed a card.' },
  shop: { icon: '💿', label: 'Record Shop', desc: 'Buy cards, relics and drinks.' },
  treasure: { icon: '🎁', label: 'Lost & Found', desc: 'A forgotten instrument case...' },
  boss: { icon: '👑', label: 'Headliner', desc: 'The headliner of this era.' },
};

// ---------- helpers ----------
export function art(obj, cls = '') {
  const icon = obj?.icon || '❔';
  if (obj?.art) return `<span class="art has-img ${cls}"><img class="art-img" src="${esc(obj.art)}" alt="" data-fallback="${esc(icon)}"></span>`;
  return `<span class="art ${cls}"><span class="emoji">${icon}</span></span>`;
}

function setTheme(eraIdx, artOverride, musicId) {
  const idx = Math.min(eraIdx, D.eras.length - 1);
  const era = D.eras[idx];
  const isTitle = musicId === 'title';
  const pal = (isTitle && D.theme?.title?.palette) || era.palette;
  const root = document.documentElement.style;
  ['bg', 'fg', 'c1', 'c2', 'c3'].forEach(k => root.setProperty('--' + k, pal[k]));
  document.body.dataset.era = isTitle ? 'title' : era.id;
  document.body.classList.toggle('light', !!pal.light);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = pal.bg;
  // resolve against the page: url() inside a CSS variable would resolve relative to css/
  const art = artOverride !== undefined ? artOverride : era.art;
  root.setProperty('--bg-img', art ? `url("${new URL(art, location.href).href}")` : 'none');
  const deco = document.getElementById('bgdeco');
  if (deco) deco.innerHTML = isTitle ? '<span class="deco-circle"></span>'
    : `<span class="deco-circle"></span><span class="deco-num">0${idx + 1}</span><span class="deco-name">${esc(era.name.replace(/^The /, ''))}</span>`;
  setKey(era.key);
  if (musicId) playMusic(musicId, D.theme?.title?.music || '');
  else playMusic(era.id, era.music || '');
}

function toast(msg) {
  const t = document.createElement('div');
  t.className = 'toast';
  t.innerHTML = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 1800);
}

const TYPE_ICON = { attack: '🗡️', skill: '🛡️', power: '✦', status: '✖', curse: '☠' };
const TYPE_HELP = {
  attack: 'Attack: deals damage.',
  skill: 'Skill: defends, draws or sets things up.',
  power: 'Power: play it once and it keeps working for the rest of the gig.',
  status: 'Status: junk that clogs your hand. Usually unplayable.',
  curse: 'Curse: a lasting problem in your deck.',
};
function rarityLabel(r) { return { starter: 'Starter', common: 'Common', uncommon: 'Uncommon', rare: 'Rare', special: 'Special', curse: 'Curse' }[r] || r; }

export function cardHTML(inst, opts = {}) {
  const d = cardDef(D, inst);
  let cost = d.cost;
  let costCls = '';
  if (opts.combat) {
    const c = combat.costOf(d);
    if (c !== null && c < d.cost) costCls = 'cheaper';
    cost = c ?? d.cost;
  }
  const mods = opts.combat ? { dmg: (b, m) => combat.playerHit(b, null, m), blk: b => combat.blockFor(b) } : {};
  const chords = chordsOf(d);
  const kws = keywordsFor(d, D);
  const tipParts = kws.keys.map(k => `<b>${k}</b>: ${GLOSSARY[k]}`)
    .concat(kws.statuses.map(s => `<b>${D.statuses[s].name}</b>: ${D.statuses[s].desc.replaceAll('{n}', 'X')}`));
  if (d.flavor) tipParts.push(`<i>${esc(d.flavor)}</i>`);
  const typeName = d.type.charAt(0).toUpperCase() + d.type.slice(1);
  return `<div class="card t-${d.type} r-${d.rarity} ${d.upgraded ? 'upgraded' : ''} ${chords.length ? 'has-chord' : ''} ${opts.cls || ''}" data-uid="${inst.uid}" ${opts.style ? `style="${opts.style}"` : ''} ${tipParts.length ? tip(tipParts.join('<br>')) : ''}>
    ${d.unplayable ? '' : `<div class="cost ${costCls}">${cost}</div>`}
    ${chords.length ? `<div class="chord-badge">${chords.join('·')}</div>` : ''}
    <div class="cname">${esc(d.name)}</div>
    <div class="cart">${art(d)}</div>
    <div class="ctype ty-${d.type}">${TYPE_ICON[d.type] || ''} ${typeName}<i class="gem g-${d.rarity}" title="${rarityLabel(d.rarity)}"></i></div>
    <div class="ctext"><span>${describeCard(d, D, mods)}</span></div>
  </div>`;
}

function relicTip(id) { const r = D.relics[id]; return `<b>${esc(r.name)}</b><br>${esc(r.desc)}`; }
function drinkTip(id) { const r = D.drinks[id]; return `<b>${esc(r.name)}</b><br>${esc(r.desc)}`; }

// ---------- top bar ----------
function topbar() {
  const ch = D.characters[run.character];
  const era = D.eras[run.era];
  const drinks = run.drinks.map((id, i) => id
    ? `<button class="drink ${ui.drinkSlot === i ? 'sel' : ''}" data-drink="${i}" ${tip(drinkTip(id) + '<br><i>Click to use or discard.</i>')}>${art(D.drinks[id])}</button>`
    : `<span class="drink empty" ${tip('Empty drink slot')}>·</span>`).join('');
  return `<div class="topbar">
    <div class="tb-group">
      <span class="tb-char" ${tip(`<b>${esc(ch.name)}</b> (${ch.instrument})`)}>${art(ch)}</span>
      <span class="tb-stat hp" ${tip('<b>Soul</b><br>' + GLOSSARY.Soul)}>❤️ ${combat && !combat.over ? combat.player.hp : run.hp}/${run.maxHp}</span>
      <span class="tb-stat gold" ${tip('<b>Tips</b><br>Spend them at the Record Shop.')}>💰 ${run.gold}</span>
      <span class="tb-drinks">${drinks}</span>
    </div>
    <div class="tb-era">${esc(era.name)} <small>· Floor ${run.floor}</small></div>
    <div class="tb-group">
      <span class="tb-relics">${run.relics.map(r => `<span class="relic" data-relic="${r}" ${tip(relicTip(r))}>${art(D.relics[r])}</span>`).join('')}</span>
      <button class="tb-btn" id="tb-deck" ${tip('View your deck')}>🂠 ${run.deck.length}</button>
      ${combat && !combat.over ? `<button class="tb-btn" id="tb-help" ${tip('What does everything mean?')}>?</button>` : ''}
      <button class="tb-btn ${musicEnabled() ? '' : 'off'}" id="tb-music" ${tip('Music on/off')}>🎵</button>
      <button class="tb-btn" id="tb-mute" ${tip('All sound on/off')}>${isMuted() ? '🔇' : '🔊'}</button>
      <button class="tb-btn" id="tb-menu" ${tip('Menu')}>☰</button>
    </div>
  </div>`;
}

function bindTopbar() {
  const root = app();
  root.querySelector('#tb-deck')?.addEventListener('click', () => showDeck());
  root.querySelector('#tb-mute')?.addEventListener('click', e => { toggleMute(); e.currentTarget.textContent = isMuted() ? '🔇' : '🔊'; });
  root.querySelector('#tb-menu')?.addEventListener('click', () => showMenu());
  root.querySelector('#tb-music')?.addEventListener('click', e => { e.currentTarget.classList.toggle('off', !toggleMusic()); });
  root.querySelector('#tb-help')?.addEventListener('click', () => showCoach());
  root.querySelectorAll('[data-drink]').forEach(b => b.addEventListener('click', () => drinkMenu(+b.dataset.drink, b)));
}

function drinkMenu(slot, anchor) {
  closePopups();
  const id = run.drinks[slot];
  if (!id) return;
  const inCombat = combat && !combat.over && combat.phase === 'player' && !ui.busy;
  const pop = document.createElement('div');
  pop.className = 'popup';
  pop.innerHTML = `<div class="popup-title">${art(D.drinks[id])} ${esc(D.drinks[id].name)}</div><p>${esc(D.drinks[id].desc)}</p>
    ${inCombat ? '<button class="btn small" data-act="use">Drink</button>' : ''}<button class="btn small ghost" data-act="toss">Discard</button>`;
  document.body.appendChild(pop);
  const r = anchor.getBoundingClientRect();
  pop.style.left = Math.min(window.innerWidth - 220, r.left) + 'px';
  pop.style.top = (r.bottom + 8) + 'px';
  pop.addEventListener('click', e => {
    const act = e.target.dataset.act;
    if (act === 'toss') { run.drinks[slot] = null; closePopups(); rerender(); }
    if (act === 'use') {
      closePopups();
      const def = D.drinks[id];
      if (needsTarget(def) && combat.alive().length > 1) { ui.drinkSlot = slot; ui.selected = null; renderCombat(); toast('Choose a target'); }
      else { combat.useDrink(slot); afterAction(); }
    }
  });
  setTimeout(() => document.addEventListener('click', closePopupsOutside, { once: true }), 0);
}
function closePopupsOutside(e) { if (!e.target.closest('.popup')) closePopups(); }
function closePopups() { document.querySelectorAll('.popup').forEach(p => p.remove()); }

let currentScreen = null;
function rerender() { if (currentScreen) currentScreen(); }

// ---------- overlays ----------
function overlay(html, { onClose, cls = '' } = {}) {
  const o = document.createElement('div');
  o.className = 'overlay ' + cls;
  o.innerHTML = `<div class="overlay-inner">${html}</div>`;
  document.body.appendChild(o);
  const close = () => { o.remove(); onClose && onClose(); };
  o.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', close));
  return { el: o, close };
}

function sortDeck(cards) {
  const order = { attack: 0, skill: 1, power: 2, status: 3, curse: 4 };
  return cards.slice().sort((a, b) => {
    const da = cardDef(D, a), db = cardDef(D, b);
    return (order[da.type] - order[db.type]) || da.name.localeCompare(db.name);
  });
}

function showDeck(cards = run.deck, title = 'Your Deck') {
  overlay(`<h2>${esc(title)} <small>(${cards.length})</small></h2>
    <div class="card-grid">${sortDeck(cards).map(c => cardHTML(c)).join('') || '<p class="muted">Empty.</p>'}</div>
    <button class="btn" data-close>Close</button>`);
}

// mode: 'remove' | 'upgrade'
function pickCard({ title, filter = () => true, mode, onPick, cancellable = true }) {
  const cards = sortDeck(run.deck.filter(filter));
  if (!cards.length) { toast('No eligible cards.'); onPick(null); return; }
  const o = overlay(`<h2>${esc(title)}</h2>
    ${mode === 'upgrade' ? '<p class="muted">Hover a card to preview the upgrade.</p>' : ''}
    <div class="card-grid pick">${cards.map(c => `<div class="pick-wrap" data-pick="${c.uid}">${cardHTML(c)}${mode === 'upgrade' ? `<div class="preview">${cardHTML({ ...c, up: true })}</div>` : ''}</div>`).join('')}</div>
    ${cancellable ? '<button class="btn ghost" data-cancel>Cancel</button>' : ''}`, { cls: 'picker' });
  o.el.querySelectorAll('[data-pick]').forEach(w => w.addEventListener('click', () => {
    sfx.click();
    o.close();
    onPick(+w.dataset.pick);
  }));
  o.el.querySelector('[data-cancel]')?.addEventListener('click', () => { o.close(); onPick(null); });
}

function showMenu() {
  const o = overlay(`<h2>Paused</h2>
    <div class="menu-col">
      <button class="btn" data-close>Resume</button>
      <button class="btn ghost" data-act="help">How to Play</button>
      <button class="btn danger" data-act="abandon">Abandon Run</button>
    </div>`);
  o.el.querySelector('[data-act="help"]').addEventListener('click', () => { o.close(); showHelp(); });
  o.el.querySelector('[data-act="abandon"]').addEventListener('click', () => {
    if (confirm('Abandon this run? Progress will be lost.')) { o.close(); R.clearRun(); run = null; combat = null; showTitle(); }
  });
}

function showHelp() {
  overlay(`<h2>How to Play</h2>
    <div class="help">
      <p>You're a young jazz musician working your way through five eras of jazz: <b>Dixieland → Swing → Bebop → Hard Bop → Cool</b>. Each era is a map of gigs ending in a <b>Headliner</b> boss. Beat all five to become a legend.</p>
      <h3>Gigs</h3>
      <p>Each turn you get <b>3 Breath</b> ⚡ and draw 5 cards. Play cards by clicking them (cards that need a target: click the card, then the enemy). Enemies show their <b>intent</b> above their heads, so you know what's coming.</p>
      <ul>
        <li><b>Soul</b> ❤️ is your health. It carries between gigs.</li>
        <li><b>Groove</b> 🛡️ blocks damage and fades at the start of your next turn.</li>
        <li><b>Swing</b> boosts your attacks. <b>Cool</b> boosts your Groove.</li>
        <li><b>Flat</b> (weak), <b>Off-Beat</b> (vulnerable) and <b>Shaky</b> (frail) are debuffs that wear off over time.</li>
      </ul>
      <h3>Tension & the ii–V–I</h3>
      <p>Some cards build <b>Tension</b> ⚡. <b>Release</b> cards spend it all for big damage.</p>
      <p><b>Chord cards</b> are marked <b>ii</b>, <b>V</b> or <b>I</b>. Play a ii, then a V, then a I (other cards in between are fine) to trigger a <b>Turnaround</b>: damage ALL enemies for 5 + 3 per Tension, gain 1 Breath and draw a card.</p>
      <h3>The Map</h3>
      <p>🎶 Gig · ⚔️ Cutting Contest (elite) · ❓ Mystery · 🎸 Jam Session (rest/upgrade) · 💿 Record Shop · 🎁 Lost & Found · 👑 Headliner</p>
      <h3>Keys</h3>
      <p><b>1–9</b> select a card · <b>E</b> end turn · <b>Esc</b> cancel · Right-click cancels targeting.</p>
    </div>
    <button class="btn" data-close>Got it</button>`);
}

// ---------- title & character select ----------
export function init(data) {
  D = data;
  document.addEventListener('mouseover', onTipOver);
  document.addEventListener('mouseout', onTipOut);
  document.addEventListener('error', e => {
    const img = e.target;
    if (img.tagName === 'IMG' && img.dataset.fallback !== undefined) {
      const s = document.createElement('span');
      s.className = 'emoji';
      img.parentElement?.classList.remove('has-img');
      s.textContent = img.dataset.fallback;
      img.replaceWith(s);
    }
  }, true);
  document.addEventListener('keydown', onKey);
  // hide tooltips whenever the screen re-renders underneath them
  new MutationObserver(() => { if (tipEl) tipEl.style.display = 'none'; }).observe(document.getElementById('app'), { childList: true });
  document.addEventListener('pointerdown', unlockAudio, { once: true });
  if (new URLSearchParams(location.search).has('debug')) installDebug();
  showTitle();
}

function showTitle() {
  currentScreen = showTitle;
  combat = null;
  setTheme(0, D.theme?.title?.art || null, 'title');
  const saved = R.loadRun();
  const valid = saved && D.characters[saved.character] && saved.map;
  app().innerHTML = `<div class="title-screen">
    <div class="sleeve">
      <div class="sleeve-top"><span>Swing Records</span><span>Vol. 1</span></div>
      <h1 class="logo"><span>Sw</span><span>ing</span></h1>
      <p class="tagline">A jazz roguelite deckbuilder</p>
      <ol class="sleeve-eras">${D.eras.map((e, i) => `<li style="--c:${e.palette.c1}"><b>0${i + 1}</b>${esc(e.name.replace(/^The /, ''))}<small>${esc(e.subtitle)}</small></li>`).join('')}</ol>
    </div>
    <div class="menu-col">
      ${valid ? `<button class="btn big" id="continue">Continue <small>${esc(D.characters[saved.character].instrument)} · ${esc(D.eras[saved.era].name)}</small></button>` : ''}
      <button class="btn big ${valid ? 'ghost' : ''}" id="new">New Run</button>
      <button class="btn ghost" id="help">How to Play</button>
    </div>
    <button class="corner-btn ${musicEnabled() ? '' : 'off'}" id="title-music" ${tip('Music on/off')}>🎵</button>
  </div>`;
  app().querySelector('#title-music').addEventListener('click', e => { e.currentTarget.classList.toggle('off', !toggleMusic()); });
  app().querySelector('#new').addEventListener('click', () => { sfx.click(); if (!valid || confirm('Start a new run? Your saved run will be lost.')) showCharSelect(); });
  app().querySelector('#help').addEventListener('click', showHelp);
  app().querySelector('#continue')?.addEventListener('click', () => { run = saved; sfx.click(); showMap(); });
}

function showCharSelect() {
  currentScreen = showCharSelect;
  setTheme(0, D.theme?.title?.art || null, 'title');
  const chars = Object.entries(D.characters);
  app().innerHTML = `<div class="screen char-select">
    <h1>Choose Your Instrument</h1>
    <div class="char-row">${chars.map(([id, c]) => `
      <button class="char-card" data-char="${id}" style="--c:${c.color}">
        <div class="char-art">${art(c)}</div>
        <h2>${esc(c.instrument)}</h2>
        <h3>${esc(c.name)}</h3>
        <p>${esc(c.description)}</p>
        <div class="char-meta">❤️ ${c.hp} Soul · 💰 ${c.gold}</div>
        <div class="char-relic" ${tip(relicTip(c.relic))}>${art(D.relics[c.relic])} ${esc(D.relics[c.relic].name)}</div>
      </button>`).join('')}
    </div>
    <button class="btn ghost" id="back">Back</button>
  </div>`;
  app().querySelectorAll('[data-char]').forEach(b => b.addEventListener('click', () => {
    sfx.power();
    run = R.newRun(D, b.dataset.char);
    run.path = [];
    showEraIntro();
  }));
  app().querySelector('#back').addEventListener('click', showTitle);
}

function showEraIntro() {
  currentScreen = showEraIntro;
  setTheme(run.era);
  const era = D.eras[run.era];
  app().innerHTML = `<div class="screen era-intro">
    <div class="era-num">Era ${run.era + 1} of ${D.eras.length}</div>
    <h1 class="era-title">${esc(era.name)}</h1>
    <h2 class="era-sub">${esc(era.subtitle)}</h2>
    <p class="era-text">${esc(era.intro)}</p>
    ${run.era > 0 ? '<p class="muted">Between eras you rest up: Soul fully restored.</p>' : ''}
    <button class="btn big" id="go">Hit the Bandstand</button>
  </div>`;
  chord('ii', 0); chord('V', 0.5); chord('I', 1.0);
  app().querySelector('#go').addEventListener('click', () => { sfx.click(); showMap(); });
}

// ---------- map ----------
function showMap() {
  currentScreen = showMap;
  document.querySelector('.coach')?.remove();
  combat = null;
  setTheme(run.era);
  run.path = run.path || [];
  R.saveRun(run);
  const reach = R.reachableNodes(run);
  const isReach = (r, c) => reach.some(p => !p.boss && p.row === r && p.col === c);
  const bossReach = reach.some(p => p.boss);
  const visited = (r, c) => run.path.some(p => !p.boss && p.row === r && p.col === c);
  const phone = window.innerWidth < 600;
  const ROW_H = phone ? 84 : 96, PAD = phone ? 84 : 96;
  const H = R.ROWS * ROW_H + PAD * 2;
  const bossY = PAD - 30;
  // deterministic wobble so the map feels hand-made rather than a grid
  const wob = (r, c, k) => { const x = Math.sin((r * 12.9898 + c * 78.233 + (run.seed % 997) + k) * 43758.5453); return x - Math.floor(x) - 0.5; };
  const span = phone ? 82 : 84, left = (100 - span) / 2;
  const posOf = (r, c) => ({ x: left + c * (span / (R.COLS - 1)) + wob(r, c, 1) * (span / (R.COLS - 1)) * 0.32, y: H - PAD - r * ROW_H + wob(r, c, 2) * ROW_H * 0.3 });
  const past = (r, c) => run.pos && !run.pos.boss && r <= run.pos.row && !visited(r, c);
  const era = D.eras[run.era];
  const bossDef = D.enemies[era.boss[0]];
  let lines = '';
  run.map.nodes.forEach((row, r) => row.forEach(n => {
    if (!n) return;
    const a = posOf(r, n.col);
    const targets = r === R.ROWS - 1 ? [{ x: 50, y: bossY, walked: run.path.some(p => p.boss), c: null }] : n.next.map(c => ({ ...posOf(r + 1, c), walked: run.path.some(p => p.row === r + 1 && p.col === c), c }));
    targets.forEach(t => {
      const walked = visited(r, n.col) && t.walked;
      const dead = past(r, n.col) || (t.c !== null && past(r + 1, t.c));
      lines += `<line x1="${a.x}%" y1="${a.y}" x2="${t.x}%" y2="${t.y}" class="${walked ? 'walked' : dead ? 'dead' : ''}"/>`;
    });
  }));
  let nodes = '';
  run.map.nodes.forEach((row, r) => row.forEach(n => {
    if (!n) return;
    const info = NODE_INFO[n.type];
    const a = posOf(r, n.col);
    const reachable = isReach(r, n.col);
    const cls = [reachable ? 'reach' : '', visited(r, n.col) ? 'visited' : '', past(r, n.col) ? 'past' : '', run.pos && !run.pos.boss && run.pos.row === r && run.pos.col === n.col ? 'current' : ''].join(' ');
    nodes += `<button class="map-node t-${n.type} ${cls}" style="left:${a.x}%;top:${a.y}px" data-row="${r}" data-col="${n.col}" ${tip(`<b>${info.label}</b><br>${info.desc}`)}><span class="node-icon">${info.icon}</span>${reachable ? `<span class="node-label">${info.label}</span>` : ''}</button>`;
  }));
  nodes += `<button class="map-node boss ${bossReach ? 'reach' : ''}" style="left:50%;top:${bossY}px" data-boss="1" ${tip(`<b>Headliner: ${esc(bossDef.name)}</b><br>Defeat them to move on to the next era.`)}>${art(bossDef)}<span class="node-label">${esc(bossDef.name)}</span></button>`;

  app().innerHTML = `${topbar()}
    <div class="map-screen">
      <div class="map-head"><h2>${esc(era.name)}</h2><span class="muted">${esc(era.subtitle)} · Pick your next stop</span></div>
      <div class="map-scroll"><div class="map" style="height:${H}px">
        <svg class="map-lines" width="100%" height="${H}" stroke-linecap="round">${lines}</svg>
        ${nodes}
      </div></div>
      <div class="map-legend">${Object.entries(NODE_INFO).map(([k, v]) => `<span><i class="leg t-${k}">${v.icon}</i>${v.label}</span>`).join('')}</div>
    </div>`;
  bindTopbar();
  app().querySelectorAll('.map-node.reach').forEach(b => b.addEventListener('click', () => {
    sfx.click();
    enterNode(b.dataset.boss ? { boss: true } : { row: +b.dataset.row, col: +b.dataset.col });
  }));
  const sc = app().querySelector('.map-scroll');
  const cur = app().querySelector('.map-node.reach');
  if (sc && cur) sc.scrollTop = Math.max(0, cur.offsetTop - sc.clientHeight * 0.62);
}

function enterNode(pos) {
  run.pos = pos;
  run.floor++;
  run.path.push(pos);
  const node = R.nodeAt(run, pos);
  switch (node.type) {
    case 'gig': case 'elite': case 'boss':
      startCombat(R.pickEncounter(run, D, node.type), node.type);
      break;
    case 'rest': showRest(); break;
    case 'shop': showShop(R.makeShop(run, D)); break;
    case 'event': showEvent(R.pickEvent(run, D)); break;
    case 'treasure': showTreasure(); break;
  }
}

// ---------- combat ----------
function startCombat(group, kind) {
  ui.kind = kind;
  ui.selected = null;
  ui.drinkSlot = null;
  ui.busy = false;
  ui.fx = [];
  ui.deadShown = new Set();
  ui.preview = null;
  ui.handSeen = new Set();
  ui.said = {};
  document.querySelector('.coach')?.remove();
  setTheme(run.era);
  combat = new Combat({ run, data: D, rng: R.rngFor(run), group, kind });
  combat.on(ev => ui.fx.push(ev));
  combat.start();
  currentScreen = renderCombat;
  renderCombat();
  let seenCoach = true;
  try { seenCoach = localStorage.getItem('swing-coach') === '1'; } catch (e) { /* ignore */ }
  if (!seenCoach && kind === 'gig') setTimeout(() => showCoach(), 900);
  if (kind === 'boss') {
    banner(D.enemies[group[0]].name, 'boss-banner');
    const line = D.banter?.boss?.[group[0]];
    if (line) setTimeout(() => say(combat.enemies[0]?.uid, line, true), 1300);
  }
  else if (kind === 'elite') banner('Cutting Contest!', 'elite-banner');
  flushFx();
}

function statusesHTML(ent) {
  return Object.entries(ent.statuses).filter(([, v]) => v).map(([id, v]) => {
    const s = D.statuses[id];
    if (!s) return '';
    return `<span class="status s-${s.type}" ${tip(`<b>${esc(s.name)}</b><br>${esc(s.desc.replaceAll('{n}', v))}`)}>${s.icon}<i>${v}</i></span>`;
  }).join('');
}

function hpBar(ent) {
  const pct = Math.max(0, ent.hp / ent.maxHp * 100);
  return `<div class="hpbar ${ent.block ? 'has-block' : ''}"><div class="hpfill" style="width:${pct}%"></div><span>${Math.max(0, ent.hp)}/${ent.maxHp}</span>
    ${ent.block ? `<div class="block-badge" ${tip('<b>Groove</b><br>' + GLOSSARY.Groove)}>🛡️${ent.block}</div>` : ''}</div>`;
}

function intentHTML(e) {
  const info = combat.intentInfo(e);
  if (!info) return '';
  const icons = { attack: '🗡️', defend: '🛡️', buff: '⬆️', debuff: '🌀', summon: '📯' };
  const parts = [];
  const words = [];
  for (const k of info.kinds) {
    if (k === 'attack') { parts.push(`<span class="int-atk">🗡️${info.dmg}${info.times > 1 ? '×' + info.times : ''}</span>`); words.push(`attack for ${info.dmg}${info.times > 1 ? ' × ' + info.times : ''}`); }
    else { parts.push(`<span>${icons[k]}</span>`); words.push({ defend: 'defend', buff: 'buff itself', debuff: 'hit you with a debuff', summon: 'call for backup' }[k]); }
  }
  return `<div class="intent" ${tip(`<b>${esc(info.name)}</b><br>Intends to ${words.join(', ')}.`)}>${parts.join('')}</div>`;
}

function renderCombat() {
  if (!combat) return;
  const c = combat;
  const p = c.player;
  const ch = D.characters[run.character];
  const targeting = !!(ui.selected || ui.drinkSlot !== null);
  const handHTML = c.hand.map((inst, i) => {
    const playable = c.canPlay(inst) && !ui.busy;
    return cardHTML(inst, { combat: true, cls: `in-hand ${playable ? 'playable' : 'unplayable'} ${ui.selected === inst.uid ? 'selected' : ''}`, style: `z-index:${i + 1}` }).replace('class="card', `data-key="${i + 1}" class="card`);
  }).join('');
  const prog = ['ii', 'V', 'I'].map((s, i) => `<span class="prog-step ${c.progression.length > i ? 'lit' : ''} ${c.progression.length === i ? 'next' : ''}">${s}</span>`).join('<span class="prog-arrow">→</span>');
  const anyPlayable = c.hand.some(h => c.canPlay(h));
  app().innerHTML = `${topbar()}
  <div class="combat ${targeting ? 'targeting' : ''} ${ui.busy ? 'busy' : ''}">
    <div class="stage">
      <div class="enemy-row n${c.enemies.filter(e => !e.dead || !ui.deadShown.has(e.uid)).length}">
        ${c.enemies.map(e => `<div class="entity enemy ${e.dead ? (ui.deadShown.has(e.uid) ? 'dead' : 'dying') : ''} ${e.def.boss ? 'boss' : ''}" data-target="${e.uid}" data-enemy="${e.uid}">
            ${e.dead ? '' : intentHTML(e)}
            <div class="figure">${art(e.def, 'cover')}</div>
            <div class="ename">${esc(e.name)}</div>
            ${hpBar(e)}
            <div class="statuses">${statusesHTML(e)}</div>
          </div>`).join('')}
      </div>
    </div>
    <div class="hand-zone">
      <div class="progression" ${tip('<b>ii → V → I</b><br>' + GLOSSARY.Turnaround)}>${prog}${c.st(p, 'tension') ? `<span class="tension-pill">⚡${c.st(p, 'tension')}</span>` : ''}</div>
      ${ui.preview ? previewHTML() : ''}
      <div class="hand">${handHTML}</div>
    </div>
    <div class="dash">
      <div class="dash-player" data-target="player">
        <div class="dash-portrait">${art(ch, 'portrait')}</div>
        <div class="dash-vitals">
          <div class="dash-name">${esc(ch.instrument)}</div>
          ${hpBar(p)}
          <div class="statuses">${statusesHTML(p)}</div>
        </div>
      </div>
      <div class="energy" ${tip('<b>Breath</b><br>' + GLOSSARY.Breath)}><b>${p.energy}</b><small>/${c.baseEnergy()}</small><span class="orb-label">Breath</span></div>
      <div class="dash-piles">
        <button class="pile" id="pile-draw" ${tip('Draw pile')}><span>Draw</span><i>${c.drawPile.length}</i></button>
        <button class="pile" id="pile-discard" ${tip('Discard pile')}><span>Used</span><i>${c.discardPile.length}</i></button>
        ${c.exhaustPile.length ? `<button class="pile" id="pile-exhaust" ${tip('Faded cards')}><span>Faded</span><i>${c.exhaustPile.length}</i></button>` : ''}
      </div>
      <button class="btn end-turn ${!ui.busy && !anyPlayable && c.phase === 'player' ? 'pulse' : ''}" id="end-turn" ${ui.busy || c.phase !== 'player' ? 'disabled' : ''}>${ui.busy ? 'Their turn' : 'End turn'}</button>
    </div>
  </div>`;
  c.enemies.forEach(e => { if (e.dead) ui.deadShown.add(e.uid); });
  let drawn = 0;
  app().querySelectorAll('.hand .card').forEach(el => {
    const uid = +el.dataset.uid;
    if (!ui.handSeen.has(uid)) { el.classList.add('drawn'); el.style.animationDelay = `${drawn++ * 0.07}s`; ui.handSeen.add(uid); }
  });
  layoutHand();
  bindTopbar();
  const root = app();
  root.querySelectorAll('.hand .card').forEach(el => el.addEventListener('click', ev => { ev.stopPropagation(); onCardClick(+el.dataset.uid, el); }));
  root.querySelectorAll('[data-enemy]').forEach(el => el.addEventListener('click', () => onEnemyClick(el.dataset.enemy)));
  root.querySelector('#end-turn').addEventListener('click', endTurn);
  root.querySelector('#pile-draw').addEventListener('click', () => showDeck(c.drawPile, 'Draw Pile (random order)'));
  root.querySelector('#pile-discard').addEventListener('click', () => showDeck(c.discardPile, 'Discard Pile'));
  root.querySelector('#pile-exhaust')?.addEventListener('click', () => showDeck(c.exhaustPile, 'Faded'));
  root.querySelector('.combat').addEventListener('contextmenu', e => { e.preventDefault(); cancelTargeting(); });
  root.querySelector('.stage').addEventListener('click', e => { if (!e.target.closest('[data-enemy]')) cancelTargeting(); });
  root.querySelector('#pv-play')?.addEventListener('click', e => { e.stopPropagation(); doPlay(ui.preview, null); });
  root.querySelector('#pv-cancel')?.addEventListener('click', e => { e.stopPropagation(); cancelTargeting(); });
}

// Fan the hand out to fit the space actually available.
function layoutHand() {
  const hand = app().querySelector('.hand');
  if (!hand) return;
  const cards = [...hand.querySelectorAll('.card')];
  const n = cards.length;
  if (!n) return;
  const W = hand.clientWidth;
  const cw = cards[0].offsetWidth;
  const spread = n > 1 ? Math.min(cw * 0.8, Math.max(12, (W - cw - Math.max(28, cw * 0.55)) / (n - 1))) : 0;
  const tilt = Math.min(3.5, 24 / n);
  cards.forEach((el, i) => {
    const off = i - (n - 1) / 2;
    el.style.setProperty('--x', `${off * spread}px`);
    el.style.setProperty('--rot', `${off * tilt}deg`);
    el.style.setProperty('--y', `${Math.abs(off) ** 2 * (spread / 45)}px`);
  });
}
window.addEventListener('resize', () => { if (currentScreen === renderCombat) layoutHand(); });

function cancelTargeting() {
  if (ui.selected || ui.drinkSlot !== null || ui.preview) { ui.selected = null; ui.drinkSlot = null; ui.preview = null; renderCombat(); }
}

function keywordRows(def) {
  const kws = keywordsFor(def, D);
  const rows = [`<div class="kw-row"><b>${TYPE_ICON[def.type] || ''} ${TYPE_HELP[def.type] || ''}</b></div>`];
  kws.keys.forEach(k => rows.push(`<div class="kw-row">${chipify(k, D)} ${chipify(GLOSSARY[k], D)}</div>`));
  kws.statuses.filter(id => !kws.keys.includes(D.statuses[id].name)).forEach(id => { const st = D.statuses[id]; rows.push(`<div class="kw-row">${chipify(st.name, D)} ${esc(st.desc.replaceAll('{n}', 'X'))}</div>`); });
  if (def.flavor) rows.push(`<div class="kw-row flavor">“${esc(def.flavor)}”</div>`);
  return rows.join('');
}

function previewHTML() {
  const inst = combat.hand.find(c => c.uid === ui.preview);
  if (!inst) { ui.preview = null; return ''; }
  const def = cardDef(D, inst);
  const playable = combat.canPlay(inst) && !ui.busy;
  const multi = needsTarget(def) && combat.alive().length > 1;
  const action = !playable ? `<div class="pv-hint bad">${def.unplayable ? 'This card can’t be played.' : 'Not enough 💨 Breath.'}</div>`
    : multi ? '<div class="pv-hint">👆 Tap an enemy to play it</div>'
    : '<button class="btn pv-play" id="pv-play">Play</button>';
  return `<div class="card-preview">
    <div class="pv-card">${cardHTML(inst, { combat: true, cls: 'big' })}</div>
    <div class="pv-info">${keywordRows(def)}<div class="pv-actions">${action}<button class="btn ghost small" id="pv-cancel">Cancel</button></div></div>
  </div>`;
}

function onCardClick(uid, el) {
  if (ui.busy || !combat || combat.over) return;
  const inst = combat.hand.find(c => c.uid === uid);
  if (!inst) return;
  ui.drinkSlot = null;
  const def = cardDef(D, inst);
  if (TOUCH && ui.preview !== uid) {
    // first tap on a phone: show the card big, with its keywords explained
    ui.preview = uid;
    ui.selected = combat.canPlay(inst) && needsTarget(def) && combat.alive().length > 1 ? uid : null;
    sfx.click();
    renderCombat();
    return;
  }
  if (!combat.canPlay(inst)) {
    sfx.error();
    el?.classList.add('shake');
    setTimeout(() => el?.classList.remove('shake'), 400);
    toast(def.unplayable ? 'That card is unplayable.' : 'Not enough Breath.');
    return;
  }
  if (needsTarget(def) && combat.alive().length > 1) {
    if (TOUCH) { ui.selected = uid; toast('👆 Tap an enemy to play it'); renderCombat(); return; }
    ui.selected = ui.selected === uid ? null : uid;
    renderCombat();
    return;
  }
  doPlay(uid, null);
}

function onEnemyClick(euid) {
  if (ui.busy || !combat) return;
  if (ui.selected) doPlay(ui.selected, euid);
  else if (ui.drinkSlot !== null) { const s = ui.drinkSlot; ui.drinkSlot = null; combat.useDrink(s, euid); afterAction(); }
}

function doPlay(uid, targetUid) {
  const cardEl = app().querySelector(`.hand .card[data-uid="${uid}"]`) || app().querySelector('.pv-card .card');
  const from = cardEl?.getBoundingClientRect();
  const ghost = cardEl?.cloneNode(true);
  const ok = combat.playCard(uid, targetUid);
  if (ok && ghost && from) flyCard(ghost, from, targetUid);
  ui.selected = null;
  ui.preview = null;
  if (!ok) sfx.error();
  afterAction();
}

function flyCard(ghost, from, targetUid) {
  const tEl = targetUid ? targetEl(targetUid) : null;
  const to = tEl ? tEl.getBoundingClientRect() : { left: window.innerWidth / 2 - 40, top: window.innerHeight * 0.3, width: 80, height: 80 };
  ghost.className = ghost.className.replace(/in-hand|playable|selected|big/g, '') + ' card-ghost';
  Object.assign(ghost.style, { left: from.left + 'px', top: from.top + 'px', width: from.width + 'px', height: from.height + 'px', transform: 'none' });
  document.body.appendChild(ghost);
  const dx = to.left + to.width / 2 - (from.left + from.width / 2);
  const dy = to.top + to.height / 2 - (from.top + from.height / 2);
  ghost.animate([
    { transform: 'translate(0,0) rotate(0) scale(1)', opacity: 1 },
    { transform: `translate(${dx * 0.55}px, ${dy * 0.55 - 40}px) rotate(${dx > 0 ? 8 : -8}deg) scale(0.8)`, opacity: 1, offset: 0.6 },
    { transform: `translate(${dx}px, ${dy}px) rotate(${dx > 0 ? 14 : -14}deg) scale(0.25)`, opacity: 0 },
  ], { duration: 420, easing: 'cubic-bezier(.3,.7,.4,1)' }).onfinish = () => ghost.remove();
}

function afterAction() {
  renderCombat();
  flushFx();
  if (combat.over) onCombatOver();
}

async function endTurn() {
  if (ui.busy || !combat || combat.phase !== 'player' || combat.over) return;
  ui.busy = true;
  ui.selected = null;
  ui.drinkSlot = null;
  ui.preview = null;
  app().querySelectorAll('.hand .card').forEach((el, i) => { el.style.animationDelay = `${i * 0.03}s`; el.classList.add('discarding'); });
  await sleep(260);
  combat.endPlayerTurn();
  renderCombat(); flushFx();
  if (combat.over) return onCombatOver();
  await sleep(380);
  for (const e of combat.alive().slice()) {
    if (combat.over) break;
    if (e.dead) continue;
    combat.enemyAct(e);
    renderCombat(); flushFx();
    await sleep(560);
  }
  if (combat.over) return onCombatOver();
  combat.startPlayerTurn();
  ui.busy = false;
  renderCombat(); flushFx();
  if (combat.over) onCombatOver();
}

function onKey(e) {
  if (document.querySelector('.overlay')) { if (e.key === 'Escape') document.querySelector('.overlay')?.remove(); return; }
  if (!combat || combat.over || currentScreen !== renderCombat) return;
  if (e.key === 'Escape') cancelTargeting();
  else if (e.key === 'e' || e.key === 'E') endTurn();
  else if (/^[0-9]$/.test(e.key)) {
    const idx = e.key === '0' ? 9 : +e.key - 1;
    const inst = combat.hand[idx];
    if (inst) onCardClick(inst.uid, app().querySelector(`.hand .card[data-uid="${inst.uid}"]`));
  }
}

// ---------- fx ----------
function targetEl(t) { return app().querySelector(`[data-target="${t}"]`); }

function floater(t, text, cls, idx = 0) {
  const el = targetEl(t);
  if (!el) return;
  const r = el.getBoundingClientRect();
  const f = document.createElement('div');
  f.className = 'floater ' + cls;
  f.innerHTML = text;
  f.style.left = (r.left + r.width / 2 + (idx % 3 - 1) * 26) + 'px';
  f.style.top = (r.top + r.height * 0.35 - idx * 8) + 'px';
  f.style.animationDelay = (idx * 0.07) + 's';
  document.body.appendChild(f);
  setTimeout(() => f.remove(), 1500);
}

// Speech bubbles: a little banter so the bandstand feels alive.
function say(target, text, force = false) {
  if (!text || !target) return;
  const now = performance.now();
  if (!force && (now - (ui.said[target] || 0) < 2200 || now - (ui.said._any || 0) < 700)) return;
  ui.said[target] = ui.said._any = now;
  const el = target === 'player' ? app().querySelector('.dash-portrait') : targetEl(target);
  if (!el) return;
  const r = el.getBoundingClientRect();
  const b = document.createElement('div');
  const below = target !== 'player' && r.top < 140;
  b.className = `speech ${target === 'player' ? 'from-player' : ''} ${below ? 'below' : ''}`;
  b.textContent = text;
  document.body.appendChild(b);
  const bw = b.offsetWidth;
  b.style.left = Math.max(8, Math.min(window.innerWidth - bw - 8, r.left + r.width / 2 - bw / 2 + (target === 'player' ? bw / 2 - 20 : 0))) + 'px';
  b.style.top = (below ? r.bottom + 10 : r.top - b.offsetHeight - 10) + 'px';
  setTimeout(() => b.classList.add('out'), 1900);
  setTimeout(() => b.remove(), 2300);
}
function banter(target, lines, chance = 0.7) {
  if (!lines || !lines.length || Math.random() > chance) return;
  say(target, lines[Math.floor(Math.random() * lines.length)]);
}
function shake(kind = '') {
  const a = app();
  a.classList.remove('shake', 'shake-big');
  void a.offsetWidth;
  a.classList.add(kind === 'big' ? 'shake-big' : 'shake');
  setTimeout(() => a.classList.remove('shake', 'shake-big'), 450);
}

function banner(text, cls = '') {
  const b = document.createElement('div');
  b.className = 'banner ' + cls;
  b.innerHTML = `<span>${text}</span>`;
  document.body.appendChild(b);
  setTimeout(() => b.remove(), 1700);
}

function flushFx() {
  const evs = ui.fx;
  ui.fx = [];
  const perTarget = {};
  const idx = t => (perTarget[t] = (perTarget[t] ?? -1) + 1);
  let hitSound = false;
  for (const ev of evs) {
    switch (ev.type) {
      case 'play':
        if (chordsOf(ev.def).length) break;
        if (ev.def.type === 'attack') sfx.attack(); else if (ev.def.type === 'power') sfx.power(); else sfx.skill();
        break;
      case 'chord': chord(ev.chord); break;
      case 'turnaround':
        shake('big');
        app().querySelector('.stage')?.classList.add('flash');
        banter('player', D.banter?.turnaround, 0.9);
        banner(`Turnaround!<small>${ev.tension ? `${ev.tension} Tension resolved · ` : ''}${ev.damage} to all</small>`, 'turnaround-banner');
        sfx.turnaround();
        break;
      case 'release': if (ev.tension) floater('player', `Release ×${ev.tension}`, 'f-release', idx('player')); if (ev.tension >= 3) banter('player', D.banter?.release, 0.7); sfx.release(); break;
      case 'hit': {
        const el = targetEl(ev.target);
        if (ev.amount > 0) {
          floater(ev.target, `-${ev.amount}`, ev.target === 'player' ? 'f-hurt' : 'f-dmg', idx(ev.target));
          if (ev.target === 'player' && ev.amount >= 10) { shake(ev.amount >= 20 ? 'big' : ''); if (ev.amount >= 12) banter('player', D.banter?.playerHurt, 0.6); }
          else if (ev.amount >= 18) shake();
          el?.classList.add('hit');
          if (!hitSound) { ev.target === 'player' ? sfx.hurt() : sfx.hit(); hitSound = true; }
        } else if (ev.blocked > 0) {
          floater(ev.target, 'Blocked', 'f-block', idx(ev.target));
          sfx.block();
        }
        break;
      }
      case 'block': if (ev.amount > 0) floater(ev.target, `+${ev.amount}🛡️`, 'f-block', idx(ev.target)); break;
      case 'heal': floater(ev.target, `+${ev.amount}❤️`, 'f-heal', idx(ev.target)); break;
      case 'status': {
        const s = D.statuses[ev.id];
        if (ev.shrugged) floater(ev.target, `Poise! (${D.statuses[ev.shrugged].name} blocked)`, 'f-status', idx(ev.target));
        else if (ev.amount > 0 && s && ev.id !== 'tension') {
          floater(ev.target, `${s.icon} ${s.name}${ev.amount > 1 ? ' +' + ev.amount : ''}`, `f-status s-${s.type}`, idx(ev.target));
          const lines = ev.target === 'player' ? D.banter?.playerStatus?.[ev.id] : D.banter?.status?.[ev.id];
          banter(ev.target, lines, 0.75);
        }
        break;
      }
      case 'enemyMove': {
        const el = targetEl(ev.enemy);
        if (el) {
          const enemy = combat.enemies.find(x => x.uid === ev.enemy);
          if (enemy?.intent?.effects?.some(o => o.type === 'damage') && D.banter?.taunt) {
            const era = D.eras[run.era].id;
            banter(ev.enemy, [...(D.banter.taunt.any || []), ...(D.banter.taunt[era] || [])], 0.22);
          }
          el.classList.add('acting');
          const b = document.createElement('div');
          b.className = 'move-bubble';
          b.textContent = ev.name;
          el.appendChild(b);
        }
        break;
      }
      case 'death': sfx.death(); banter(ev.target, D.banter?.enemyDeath, 0.8); break;
      case 'steal': floater('player', `-${ev.amount}💰`, 'f-hurt', idx('player')); break;
      case 'relic': floater('player', `${D.relics[ev.id].icon} ${D.relics[ev.id].name}`, 'f-status', idx('player')); break;
      case 'encore': floater('player', '👏 Encore!', 'f-status', idx('player')); break;
      case 'energy': floater('player', `+${ev.amount}⚡`, 'f-status', idx('player')); break;
      case 'summon': sfx.power(); break;
      case 'addCard': if (ev.to !== 'hand') floater('player', `+${D.cards[ev.id].name}`, 'f-status', idx('player')); break;
    }
  }
}

function onCombatOver() {
  ui.busy = true;
  const won = combat.result === 'win';
  setTimeout(() => {
    if (won) {
      sfx.victory();
      banter('player', D.banter?.win, 1);
      run.stats[ui.kind === 'boss' ? 'bosses' : ui.kind === 'elite' ? 'elites' : 'gigs']++;
      if (run.relics.includes('diner_coffee')) R.healRun(run, 6);
      showRewards(ui.kind);
    } else {
      sfx.defeat();
      showGameOver();
    }
  }, 900);
}

// ---------- rewards ----------
function showRewards(kind) {
  const rw = R.combatRewards(run, D, kind);
  const state = { gold: false, drink: false, relic: false, card: false, boss: false };
  const isFinal = kind === 'boss' && run.era === D.eras.length - 1;
  if (isFinal) { R.clearRun(); showVictory(); return; }
  combat = null;
  const render = () => {
    currentScreen = render;
    app().innerHTML = `${topbar()}
    <div class="screen rewards">
      <h1>${kind === 'boss' ? 'Headliner Defeated!' : kind === 'elite' ? 'Contest Won!' : 'Gig Complete!'}</h1>
      <p class="muted">${kind === 'boss' ? 'The crowd is on its feet. Word of you spreads to the next scene.' : 'The crowd loved it. Collect your rewards.'}</p>
      <div class="reward-list">
        <button class="reward ${state.gold ? 'taken' : ''}" data-r="gold">💰 ${rw.gold} Tips</button>
        ${rw.drink ? `<button class="reward ${state.drink ? 'taken' : ''}" data-r="drink" ${tip(drinkTip(rw.drink))}>${art(D.drinks[rw.drink])} ${esc(D.drinks[rw.drink].name)}</button>` : ''}
        ${rw.relic ? `<button class="reward ${state.relic ? 'taken' : ''}" data-r="relic" ${tip(relicTip(rw.relic))}>${art(D.relics[rw.relic])} ${esc(D.relics[rw.relic].name)}</button>` : ''}
      </div>
      ${rw.bossRelics?.length && !state.boss ? `<h2>Choose a Headliner Relic</h2>
        <div class="boss-relics">${rw.bossRelics.map(id => `<button class="boss-relic" data-boss-relic="${id}">${art(D.relics[id], 'big')}<b>${esc(D.relics[id].name)}</b><span>${esc(D.relics[id].desc)}</span></button>`).join('')}</div>` : ''}
      ${!state.card && rw.cards.length ? `<h2>Add a card to your deck</h2>
        <div class="card-choices">${rw.cards.map((c, i) => `<div class="choice" data-card="${i}">${cardHTML({ uid: 'r' + i, id: c.id, up: c.up })}</div>`).join('')}</div>
        <button class="btn ghost small" id="skip-card">Skip card</button>` : ''}
      <button class="btn big" id="continue">${kind === 'boss' ? 'Onward to the next era →' : 'Continue →'}</button>
    </div>`;
    bindTopbar();
    const root = app();
    root.querySelectorAll('[data-r]').forEach(b => b.addEventListener('click', () => {
      const r = b.dataset.r;
      if (state[r]) return;
      if (r === 'gold') { run.gold += rw.gold; sfx.coin(); }
      if (r === 'drink') { if (!R.gainDrink(run, rw.drink)) { toast('Your drink slots are full. Discard one first.'); return; } sfx.click(); }
      if (r === 'relic') { R.gainRelic(run, D, rw.relic); sfx.power(); }
      state[r] = true;
      render();
    }));
    root.querySelectorAll('[data-boss-relic]').forEach(b => b.addEventListener('click', () => {
      R.gainRelic(run, D, b.dataset.bossRelic); state.boss = true; sfx.power(); render();
    }));
    root.querySelectorAll('[data-card]').forEach(b => b.addEventListener('click', () => {
      const c = rw.cards[+b.dataset.card];
      R.addCard(run, c.id, c.up);
      state.card = true;
      sfx.skill();
      render();
    }));
    root.querySelector('#skip-card')?.addEventListener('click', () => { state.card = true; render(); });
    root.querySelector('#continue').addEventListener('click', () => {
      if (!state.gold) run.gold += rw.gold;   // never lose gold by accident
      if (kind === 'boss') { R.advanceEra(run, D); run.path = []; showEraIntro(); }
      else showMap();
    });
  };
  render();
}

// ---------- rest ----------
function showRest() {
  currentScreen = showRest;
  const heal = R.restHeal(run);
  const noRest = run.relics.includes('steinway');
  const canUp = run.deck.some(c => canUpgrade(D, c));
  app().innerHTML = `${topbar()}
  <div class="screen rest">
    <div class="scene-icon">🎸</div>
    <h1>Jam Session</h1>
    <p class="muted">A quiet back room after hours. A few friendly players are noodling on a blues.</p>
    <div class="rest-choices">
      <button class="rest-choice" id="rest" ${noRest ? 'disabled' : ''}><span>😴</span><b>Rest</b><small>${noRest ? 'Your Concert Grand needs tuning…' : `Heal ${heal} Soul`}</small></button>
      <button class="rest-choice" id="shed" ${canUp ? '' : 'disabled'}><span>🪵</span><b>Woodshed</b><small>Upgrade a card</small></button>
    </div>
  </div>`;
  bindTopbar();
  app().querySelector('#rest').addEventListener('click', () => { R.healRun(run, heal); sfx.power(); toast(`Healed ${heal} Soul`); showMap(); });
  app().querySelector('#shed').addEventListener('click', () => pickCard({
    title: 'Woodshed: upgrade a card', mode: 'upgrade', filter: c => canUpgrade(D, c),
    onPick: uid => { if (uid === null) return; R.upgradeCard(run, D, uid); sfx.power(); showMap(); },
  }));
}

// ---------- treasure ----------
function showTreasure() {
  currentScreen = showTreasure;
  const relic = R.randomRelic(run, D);
  const gold = R.rngFor(run).int(20, 40);
  let opened = false;
  const render = () => {
    currentScreen = render;
    app().innerHTML = `${topbar()}
    <div class="screen treasure">
      <h1>Lost & Found</h1>
      <p class="muted">Under the bandstand, someone left an old instrument case covered in tour stickers.</p>
      ${opened ? `<div class="treasure-loot">
          ${relic ? `<div class="loot" ${tip(relicTip(relic))}>${art(D.relics[relic], 'big')}<b>${esc(D.relics[relic].name)}</b><span>${esc(D.relics[relic].desc)}</span></div>` : ''}
          <div class="loot">💰<b>${gold} Tips</b></div>
        </div>
        <button class="btn big" id="continue">Continue →</button>`
        : '<button class="case" id="open">🧳<small>Open it</small></button>'}
    </div>`;
    bindTopbar();
    app().querySelector('#open')?.addEventListener('click', () => {
      opened = true;
      if (relic) R.gainRelic(run, D, relic);
      run.gold += gold;
      sfx.coin(); sfx.power();
      render();
    });
    app().querySelector('#continue')?.addEventListener('click', showMap);
  };
  render();
}

// ---------- shop ----------
function showShop(shop) {
  const render = () => {
    currentScreen = render;
    const item = (kind, it, i, inner) => `<div class="shop-item ${it.sold ? 'sold' : ''} ${run.gold < it.price ? 'poor' : ''}" data-buy="${kind}:${i}">
      ${inner}<div class="price ${it.sale ? 'sale' : ''}">💰 ${it.price}${it.sale ? ' <small>SALE</small>' : ''}</div></div>`;
    app().innerHTML = `${topbar()}
    <div class="screen shop">
      <h1>💿 The Record Shop</h1>
      <p class="muted">"Got some rare pressings in the back, friend. Take a look."</p>
      <h2>Cards</h2>
      <div class="shop-row">${shop.cards.map((it, i) => item('card', it, i, cardHTML({ uid: 's' + i, id: it.id }))).join('')}</div>
      <div class="shop-split">
        <div><h2>Relics</h2><div class="shop-row">${shop.relics.map((it, i) => item('relic', it, i, `<div class="relic-tile" ${tip(relicTip(it.id))}>${art(D.relics[it.id], 'big')}<b>${esc(D.relics[it.id].name)}</b></div>`)).join('') || '<p class="muted">Sold out.</p>'}</div></div>
        <div><h2>Drinks</h2><div class="shop-row">${shop.drinks.map((it, i) => item('drink', it, i, `<div class="relic-tile" ${tip(drinkTip(it.id))}>${art(D.drinks[it.id], 'big')}<b>${esc(D.drinks[it.id].name)}</b></div>`)).join('')}</div></div>
        <div><h2>Services</h2><div class="shop-row">
          <div class="shop-item ${shop.removed ? 'sold' : ''} ${run.gold < shop.removePrice ? 'poor' : ''}" data-buy="remove:0">
            <div class="relic-tile" ${tip('Remove a card from your deck permanently.')}><span class="emoji big">✂️</span><b>Cut a Card</b></div>
            <div class="price">💰 ${shop.removePrice}</div></div>
        </div></div>
      </div>
      <button class="btn big" id="leave">Leave Shop →</button>
    </div>`;
    bindTopbar();
    app().querySelectorAll('[data-buy]').forEach(el => el.addEventListener('click', () => {
      const [kind, i] = el.dataset.buy.split(':');
      if (kind === 'remove') {
        if (shop.removed) return;
        if (run.gold < shop.removePrice) { sfx.error(); toast('Not enough Tips.'); return; }
        pickCard({ title: 'Cut a card from your deck', mode: 'remove', onPick: uid => {
          if (uid === null) return;
          run.gold -= shop.removePrice; R.removeCard(run, uid); run.removeCost += 25; shop.removed = true; sfx.coin(); render();
        } });
        return;
      }
      const list = { card: shop.cards, relic: shop.relics, drink: shop.drinks }[kind];
      const it = list[+i];
      if (it.sold) return;
      if (run.gold < it.price) { sfx.error(); toast('Not enough Tips.'); return; }
      if (kind === 'drink' && !run.drinks.includes(null)) { sfx.error(); toast('Your drink slots are full.'); return; }
      run.gold -= it.price;
      it.sold = true;
      if (kind === 'card') R.addCard(run, it.id);
      if (kind === 'relic') R.gainRelic(run, D, it.id);
      if (kind === 'drink') R.gainDrink(run, it.id);
      sfx.coin();
      render();
    }));
    app().querySelector('#leave').addEventListener('click', showMap);
  };
  render();
}

// ---------- events ----------
function showEvent(id) {
  const ev = D.events[id];
  let result = null;
  const render = () => {
    currentScreen = render;
    app().innerHTML = `${topbar()}
    <div class="screen event">
      <div class="event-art">${art(ev, 'big')}</div>
      <h1>${esc(ev.name)}</h1>
      <p class="event-text">${esc(result ? result.text : ev.text)}</p>
      ${result ? `<div class="event-log">${result.log.map(l => `<div>${esc(l)}</div>`).join('')}</div>
        <button class="btn big" id="continue">Continue →</button>`
        : `<div class="event-choices">${ev.choices.map((ch, i) => {
          const ok = R.choiceAvailable(run, ch);
          return `<button class="event-choice" data-choice="${i}" ${ok ? '' : 'disabled'}><b>${esc(ch.label)}</b><span>${esc(ch.desc)}</span></button>`;
        }).join('')}</div>`}
    </div>`;
    bindTopbar();
    app().querySelectorAll('[data-choice]').forEach(b => b.addEventListener('click', () => {
      const ch = ev.choices[+b.dataset.choice];
      sfx.click();
      const out = R.applyRunOps(run, D, ch.effects);
      result = { text: out.text || ch.result || '', log: out.log };
      processPending(out.pending, () => render());
    }));
    app().querySelector('#continue')?.addEventListener('click', showMap);
  };
  const processPending = (pending, done) => {
    const next = pending.shift();
    if (!next) return done();
    if (next.type === 'fight') { startCombat(next.group, next.kind); return; }
    const many = next.count > 1 ? ` (${next.count} left)` : '';
    if (next.type === 'remove') {
      pickCard({ title: 'Remove a card' + many, mode: 'remove', cancellable: false, onPick: uid => {
        if (uid !== null) { const c = run.deck.find(x => x.uid === uid); result.log.push(`Removed ${cardDef(D, c).name}`); R.removeCard(run, uid); }
        if (next.count > 1) pending.unshift({ ...next, count: next.count - 1 });
        processPending(pending, done);
      } });
    } else if (next.type === 'upgrade') {
      pickCard({ title: 'Upgrade a card' + many, mode: 'upgrade', cancellable: false, filter: c => canUpgrade(D, c), onPick: uid => {
        if (uid !== null) { R.upgradeCard(run, D, uid); result.log.push(`Upgraded ${D.cards[run.deck.find(x => x.uid === uid).id].name}`); }
        if (next.count > 1) pending.unshift({ ...next, count: next.count - 1 });
        processPending(pending, done);
      } });
    }
  };
  render();
}

// ---------- end screens ----------
function summaryHTML() {
  const s = run.stats;
  return `<div class="summary">
    <div><b>${D.characters[run.character].instrument}</b><small>Instrument</small></div>
    <div><b>${D.eras[run.era].name}</b><small>Era reached</small></div>
    <div><b>${run.floor}</b><small>Floors</small></div>
    <div><b>${s.gigs + s.elites + s.bosses}</b><small>Gigs won</small></div>
    <div><b>${s.turnarounds || 0}</b><small>Turnarounds</small></div>
    <div><b>${s.damageDealt || 0}</b><small>Damage dealt</small></div>
  </div>`;
}

function showGameOver() {
  currentScreen = showGameOver;
  R.clearRun();
  stopMusic();
  const killers = combat ? combat.enemies.map(e => e.name).join(' & ') : 'the crowd';
  app().innerHTML = `<div class="screen end-screen">
    <div class="scene-icon">${art(D.characters[run.character])}💔</div>
    <h1>The Gig Is Over</h1>
    <p class="muted">You were booed off stage by ${esc(killers)}.</p>
    ${summaryHTML()}
    <button class="btn big" id="again">Try Again</button>
    <button class="btn ghost" id="title">Title Screen</button>
  </div>`;
  app().querySelector('#again').addEventListener('click', showCharSelect);
  app().querySelector('#title').addEventListener('click', showTitle);
  combat = null;
}

function showVictory() {
  currentScreen = showVictory;
  combat = null;
  playMusic('swing');
  app().innerHTML = `<div class="screen end-screen victory">
    <div class="notes-bg">${'♪♫♩♬'.repeat(8).split('').map((n, i) => `<span style="--i:${i}">${n}</span>`).join('')}</div>
    <div class="scene-icon">🏆</div>
    <h1>A Living Legend</h1>
    <p>From the streets of New Orleans to the fog of the Pacific coast, you played through the whole history of jazz. They'll be transcribing your solos for a hundred years.</p>
    ${summaryHTML()}
    <button class="btn big" id="again">Play Again</button>
  </div>`;
  sfx.victory();
  app().querySelector('#again').addEventListener('click', showCharSelect);
}

// ---------- tooltips ----------
let tipEl = null;
function onTipOver(e) {
  const t = e.target.closest?.('[data-tip]');
  if (!t) return;
  if (!tipEl) { tipEl = document.createElement('div'); tipEl.className = 'tooltip'; document.body.appendChild(tipEl); }
  tipEl.innerHTML = t.dataset.tip;
  tipEl.style.display = 'block';
  const r = t.getBoundingClientRect();
  const tw = tipEl.offsetWidth, th = tipEl.offsetHeight;
  let x = r.right + 10, y = r.top;
  if (x + tw > window.innerWidth - 8) x = r.left - tw - 10;
  if (x < 8) { x = Math.max(8, Math.min(window.innerWidth - tw - 8, r.left + r.width / 2 - tw / 2)); y = r.top - th - 10; if (y < 8) y = r.bottom + 10; }
  y = Math.max(8, Math.min(window.innerHeight - th - 8, y));
  tipEl.style.left = x + 'px';
  tipEl.style.top = y + 'px';
}
function onTipOut(e) {
  const t = e.target.closest?.('[data-tip]');
  if (t && !t.contains(e.relatedTarget) && tipEl) tipEl.style.display = 'none';
}

// ---------- debug helpers (open the game with ?debug) ----------
function installDebug() {
  window.swingDebug = {
    get run() { return run; },
    get combat() { return combat; },
    start(char = 'trumpet') { run = R.newRun(D, char); run.path = []; showMap(); },
    screen(type) { if (!run) this.start(); ({ rest: showRest, treasure: showTreasure, shop: () => showShop(R.makeShop(run, D)), event: () => showEvent(R.pickEvent(run, D)), map: showMap, victory: showVictory, gameover: showGameOver, era: showEraIntro })[type](); },
    event(id) { if (!run) this.start(); showEvent(id); },
    fight(group, kind = 'gig') { if (!run) this.start(); startCombat(group, kind); },
    boss(era) { if (!run) this.start(); if (era !== undefined) { run.era = era; setTheme(era); } startCombat(D.eras[run.era].boss, 'boss'); },
    win() { if (combat) { combat.alive().forEach(e => combat.killEnemy(e)); afterAction(); } },
    gold(n = 500) { run.gold += n; rerender(); },
    card(id, up = false) { R.addCard(run, id, up); rerender(); },
    relic(id) { R.gainRelic(run, D, id); rerender(); },
    era(i) { run.era = i; run.pos = null; run.map = R.generateMap(R.rngFor(run)); run.path = []; showEraIntro(); },
  };
  console.info('swingDebug ready: swingDebug.fight([...]), .boss(era), .screen("shop"), .event(id), .win(), .gold(), .card(id), .relic(id), .era(i)');
}

// ---------- "what does everything mean?" tour ----------
// Dims the fight and points at one part of the real interface at a time, like a labelled diagram.
function showCoach() {
  if (currentScreen !== renderCombat || !combat) return;
  try { localStorage.setItem('swing-coach', '1'); } catch (e) { /* ignore */ }
  document.querySelector('.coach')?.remove();
  const root = app();
  const pick = sel => root.querySelector(sel);
  const handCards = root.querySelectorAll('.hand .card');
  const steps = [
    [pick('.entity.enemy:not(.dead):not(.dying) .intent'), 'Intent', 'What this enemy will do on its turn. 🗡️ means it attacks for that much damage. Plan around it.'],
    [pick('.entity.enemy:not(.dead):not(.dying) .figure'), 'Enemies', 'Bring every enemy’s bar to zero to win the gig.'],
    [pick('.dash-player .hpbar'), '❤️ Soul', 'Your health. It carries over between gigs, so guard it.'],
    [pick('.dash-player .hpbar'), '🛡️ Groove', 'Your block. It shows up here in blue and soaks up hits before your Soul does. It drains at the start of your next turn.'],
    [pick('.entity .statuses .status'), 'Effects', 'Buffs and debuffs like ⚡ Tension, 🎷 Swing or 💫 Off-Beat. Tap or hover one to see what it does.'],
    [pick('.energy'), '💨 Breath', 'Spend it to play cards. Each card’s cost is in its top-left circle. Refills every turn.'],
    [handCards[handCards.length - 1], 'Your hand', TOUCH ? 'Tap a card to read it big, with every keyword explained. Tap again to play it.' : 'Hover a card to read it. Click to play it.'],
    [pick('.progression'), '🎼 ii → V → I', 'Chord cards are marked ii, V or I. Play them in that order for a 🔄 Turnaround: damage to everyone plus a free Breath.'],
    [pick('#end-turn'), 'End turn', 'When you are done, the enemies act. Then you draw 5 fresh cards.'],
    [pick('#tb-help'), 'Need a reminder?', 'Tap ? any time to see this again.'],
  ].filter(s => s[0]);
  const o = document.createElement('div');
  o.className = 'coach';
  document.body.appendChild(o);
  let i = 0;
  const show = () => {
    if (i >= steps.length) { o.remove(); return; }
    const [el, title, text] = steps[i];
    const r = el.getBoundingClientRect();
    const W = window.innerWidth, H = window.innerHeight;
    const boxW = Math.min(300, W - 32);
    const cx = r.left + r.width / 2;
    const below = r.top + r.height / 2 < H / 2;
    const x = Math.max(16, Math.min(W - boxW - 16, cx - boxW / 2));
    const lx = Math.max(x + 18, Math.min(x + boxW - 18, cx));
    o.innerHTML = `<div class="coach-ring" style="left:${r.left - 6}px;top:${r.top - 6}px;width:${r.width + 12}px;height:${r.height + 12}px"></div>
      <div class="coach-label" style="left:${x}px;width:${boxW}px;${below ? `top:${r.bottom + 26}px` : `bottom:${H - r.top + 26}px`}">
        <span class="coach-arrow ${below ? 'up' : 'down'}" style="left:${lx - x - 9}px"></span>
        <b>${title}</b><span>${text}</span>
        <div class="coach-nav"><small>${i + 1} / ${steps.length}</small>
          <button class="btn small ghost" data-skip>Skip</button><button class="btn small" data-next>${i === steps.length - 1 ? 'Got it' : 'Next'}</button></div>
      </div>`;
    o.querySelector('[data-skip]').addEventListener('click', e => { e.stopPropagation(); o.remove(); });
  };
  o.addEventListener('click', () => { i++; show(); });
  show();
}
