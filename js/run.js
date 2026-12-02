// Run-level state: map generation, rewards, shops, events, persistence. No DOM.
import { RNG } from './rng.js';
import { canUpgrade } from './cards.js';

export const ROWS = 9;   // floors per era before the boss
export const COLS = 7;
export const SAVE_KEY = 'swing-run-v1';

const rngs = new WeakMap();
export function rngFor(run) {
  let r = rngs.get(run);
  if (!r) { r = new RNG(run.rngState); rngs.set(run, r); }
  return r;
}
export function syncRng(run) { run.rngState = rngFor(run).s; }

export function newRun(data, charId, seed = Math.floor(Math.random() * 2 ** 31)) {
  const ch = data.characters[charId];
  const run = {
    version: 1, seed, rngState: seed, character: charId,
    hp: ch.hp, maxHp: ch.hp, gold: ch.gold,
    deck: [], relics: [], drinks: [null, null, null],
    uidSeq: 0, era: 0, floor: 0, map: null, pos: null,
    removeCost: 75, flags: {}, eraFights: 0, lastEncounter: null, seenEvents: [],
    stats: { gigs: 0, elites: 0, bosses: 0, turnarounds: 0, damageDealt: 0 },
  };
  ch.deck.forEach(id => addCard(run, id));
  gainRelic(run, data, ch.relic);
  run.map = generateMap(rngFor(run));
  syncRng(run);
  return run;
}

export function addCard(run, id, up = false) {
  const inst = { uid: ++run.uidSeq, id, up: !!up };
  run.deck.push(inst);
  return inst;
}
export function removeCard(run, uid) { run.deck = run.deck.filter(c => c.uid !== uid); }
export function upgradeCard(run, data, uid) {
  const c = run.deck.find(x => x.uid === uid);
  if (c && canUpgrade(data, c)) c.up = true;
}

export function gainRelic(run, data, id) {
  if (!id || run.relics.includes(id)) return;
  run.relics.push(id);
  const r = data.relics[id];
  if (r?.onPickup) applyRunOps(run, data, r.onPickup);
}

export function gainDrink(run, id) {
  const slot = run.drinks.indexOf(null);
  if (slot < 0) return false;
  run.drinks[slot] = id;
  return true;
}

export function healRun(run, v) { run.hp = Math.min(run.maxHp, run.hp + v); }

// ---------- map ----------
export function generateMap(rng) {
  const nodes = Array.from({ length: ROWS }, () => Array(COLS).fill(null));
  const node = (r, c) => nodes[r][c] || (nodes[r][c] = { row: r, col: c, type: null, next: [] });
  for (let p = 0; p < 6; p++) {
    let c = p === 0 ? rng.int(0, 2) : p === 1 ? rng.int(4, 6) : rng.int(0, COLS - 1);
    for (let r = 0; r < ROWS; r++) {
      const n = node(r, c);
      if (r === ROWS - 1) break;
      let nc = Math.max(0, Math.min(COLS - 1, c + rng.int(-1, 1)));
      // avoid crossing edges
      if (nc === c + 1 && nodes[r][c + 1]?.next.includes(c)) nc = c;
      if (nc === c - 1 && nodes[r][c - 1]?.next.includes(c)) nc = c;
      if (!n.next.includes(nc)) n.next.push(nc);
      c = nc;
    }
  }
  const parents = (n) => n.row === 0 ? [] : nodes[n.row - 1].filter(x => x && x.next.includes(n.col));
  const special = ['elite', 'rest', 'shop'];
  for (let r = 0; r < ROWS; r++) {
    for (const n of nodes[r]) {
      if (!n) continue;
      if (r === 0) { n.type = 'gig'; continue; }
      if (r === Math.floor(ROWS / 2)) { n.type = 'treasure'; continue; }
      if (r === ROWS - 1) { n.type = 'rest'; continue; }
      for (let tries = 0; tries < 6; tries++) {
        const opts = [['gig', 45], ['event', 22], ['shop', 8]];
        if (r >= 2) opts.push(['elite', 13]);
        if (r >= 2 && r !== ROWS - 2) opts.push(['rest', 10]);
        n.type = rng.weighted(opts, o => o[1])[0];
        if (!special.includes(n.type) || !parents(n).some(pn => pn.type === n.type)) break;
      }
    }
  }
  // guarantee at least one shop
  const all = nodes.flat().filter(Boolean);
  if (!all.some(n => n.type === 'shop')) {
    const cands = all.filter(n => n.row >= 1 && n.row <= ROWS - 2 && n.type !== 'treasure');
    if (cands.length) rng.pick(cands).type = 'shop';
  }
  nodes.forEach(row => row.forEach(n => n && n.next.sort((a, b) => a - b)));
  return { nodes };
}

export function reachableNodes(run) {
  const { nodes } = run.map;
  if (!run.pos) return nodes[0].filter(Boolean).map(n => ({ row: 0, col: n.col }));
  if (run.pos.boss) return [];
  if (run.pos.row === ROWS - 1) return [{ boss: true }];
  const cur = nodes[run.pos.row][run.pos.col];
  return cur.next.map(c => ({ row: run.pos.row + 1, col: c }));
}

export function nodeAt(run, pos) { return pos.boss ? { type: 'boss' } : run.map.nodes[pos.row][pos.col]; }

// ---------- encounters & rewards ----------
export function pickEncounter(run, data, kind) {
  const rng = rngFor(run);
  const era = data.eras[run.era];
  if (kind === 'boss') return era.boss;
  const pool = kind === 'elite' ? era.encounters.elite : (run.eraFights < 2 ? era.encounters.easy : era.encounters.normal);
  const choices = pool.filter(g => JSON.stringify(g) !== run.lastEncounter);
  const g = rng.pick(choices.length ? choices : pool);
  run.lastEncounter = JSON.stringify(g);
  if (kind !== 'elite') run.eraFights++;
  return g;
}

export function eraIndex(data, id) { return data.eras.findIndex(e => e.id === id); }

export function cardPool(run, data, rarity) {
  return Object.entries(data.cards)
    .filter(([, c]) => c.rarity === rarity && (c.pool === 'shared' || c.pool === run.character) && (!c.era || eraIndex(data, c.era) <= run.era))
    .map(([id]) => id);
}

export function randomCard(run, data, rarity) {
  const rng = rngFor(run);
  const pool = cardPool(run, data, rarity);
  return pool.length ? rng.pick(pool) : null;
}

export function cardChoices(run, data, kind) {
  const rng = rngFor(run);
  const count = 3 + (run.relics.includes('signed_photo') ? 1 : 0);
  const weights = kind === 'boss' ? [['rare', 1]] : kind === 'elite' ? [['common', 45], ['uncommon', 42], ['rare', 13]] : [['common', 60], ['uncommon', 35], ['rare', 5]];
  const out = [];
  let guard = 0;
  while (out.length < count && guard++ < 100) {
    const rarity = rng.weighted(weights, w => w[1])[0];
    const id = randomCard(run, data, rarity);
    if (!id || out.some(o => o.id === id)) continue;
    out.push({ id, up: rng.chance(run.era * 0.08) });
  }
  return out;
}

export function randomRelic(run, data, rarity = null) {
  const rng = rngFor(run);
  const r = rarity || rng.weighted([['common', 50], ['uncommon', 33], ['rare', 17]], w => w[1])[0];
  let pool = Object.keys(data.relics).filter(id => data.relics[id].rarity === r && !run.relics.includes(id));
  if (!pool.length) pool = Object.keys(data.relics).filter(id => ['common', 'uncommon', 'rare'].includes(data.relics[id].rarity) && !run.relics.includes(id));
  return pool.length ? rng.pick(pool) : null;
}

export function bossRelicChoices(run, data) {
  const rng = rngFor(run);
  const pool = Object.keys(data.relics).filter(id => data.relics[id].rarity === 'boss' && !run.relics.includes(id));
  return rng.shuffle(pool).slice(0, 3);
}

export function randomDrink(run, data) { return rngFor(run).pick(Object.keys(data.drinks)); }

export function combatRewards(run, data, kind) {
  const rng = rngFor(run);
  const rewards = { gold: 0, cards: cardChoices(run, data, kind), drink: null, relic: null, bossRelics: null };
  let g = kind === 'boss' ? rng.int(70, 90) : kind === 'elite' ? rng.int(25, 35) + run.era * 4 : rng.int(10, 20) + run.era * 3;
  if (run.relics.includes('tip_jar')) g += 12;
  if (run.relics.includes('record_deal')) g = Math.floor(g / 2);
  rewards.gold = g;
  if (rng.chance(kind === 'gig' ? 0.4 : 0.5)) rewards.drink = randomDrink(run, data);
  if (kind === 'elite') rewards.relic = randomRelic(run, data);
  if (kind === 'boss' && run.era < data.eras.length - 1) rewards.bossRelics = bossRelicChoices(run, data);
  return rewards;
}

// ---------- shop ----------
const CARD_PRICE = { common: 50, uncommon: 75, rare: 150 };
const RELIC_PRICE = { common: 150, uncommon: 230, rare: 300 };
export function makeShop(run, data) {
  const rng = rngFor(run);
  const disc = run.relics.includes('union_card') ? 0.8 : 1;
  const vary = p => Math.round(p * (0.9 + rng.next() * 0.2) * disc);
  const cards = [];
  let guard = 0;
  while (cards.length < 6 && guard++ < 100) {
    const rarity = rng.weighted([['common', 55], ['uncommon', 37], ['rare', 8]], w => w[1])[0];
    const id = randomCard(run, data, rarity);
    if (!id || cards.some(c => c.id === id)) continue;
    cards.push({ id, price: vary(CARD_PRICE[rarity]), sold: false });
  }
  if (cards.length) { const s = rng.pick(cards); s.price = Math.round(s.price / 2); s.sale = true; }
  const relics = [];
  for (let i = 0; i < 3; i++) {
    const id = randomRelic(run, data);
    if (id && !relics.some(r => r.id === id)) relics.push({ id, price: vary(RELIC_PRICE[data.relics[id].rarity] || 200), sold: false });
  }
  const drinks = [];
  for (let i = 0; i < 3; i++) drinks.push({ id: randomDrink(run, data), price: vary(rng.int(50, 75)), sold: false });
  return { cards, relics, drinks, removePrice: Math.round(run.removeCost * disc), removed: false };
}

// ---------- events ----------
export function pickEvent(run, data) {
  const rng = rngFor(run);
  const eraId = data.eras[run.era].id;
  const fits = Object.keys(data.events).filter(id => {
    const ev = data.events[id];
    return ev.eras.includes(eraId) || ev.eras.includes('any');
  });
  let pool = fits.filter(id => !run.seenEvents.includes(id));
  if (!pool.length) pool = fits;
  const id = rng.pick(pool);
  run.seenEvents.push(id);
  return id;
}

export function choiceAvailable(run, choice) {
  const req = choice.require;
  if (!req) return true;
  if (req.gold && run.gold < req.gold) return false;
  if (req.relics && run.relics.length < req.relics) return false;
  return true;
}

// Applies out-of-combat effects. Returns { log: [...], pending: [...] }.
// Pending items need UI interaction: removeCard, upgradeCard, fight.
export function applyRunOps(run, data, ops, out = { log: [], pending: [] }) {
  const rng = rngFor(run);
  for (const op of ops || []) {
    switch (op.type) {
      case 'gold':
        run.gold = Math.max(0, run.gold + op.value);
        out.log.push(op.value >= 0 ? `+${op.value} Tips` : `${op.value} Tips`);
        break;
      case 'heal': healRun(run, op.value); out.log.push(`Healed ${op.value} Soul`); break;
      case 'loseHp': run.hp = Math.max(1, run.hp - op.value); out.log.push(`Lost ${op.value} Soul`); break;
      case 'maxHp':
        run.maxHp = Math.max(1, run.maxHp + op.value);
        run.hp = op.value > 0 ? run.hp + op.value : Math.min(run.hp, run.maxHp);
        out.log.push(`${op.value > 0 ? '+' : ''}${op.value} max Soul`);
        break;
      case 'addCard': {
        const id = op.card || randomCard(run, data, op.rarity || 'common');
        if (id) { addCard(run, id, op.up); out.log.push(`Added ${data.cards[id].name}${op.up ? '+' : ''} to your deck`); out.added = (out.added || []).concat({ id, up: !!op.up }); }
        break;
      }
      case 'upgradeRandom': {
        const cands = rng.shuffle(run.deck.filter(c => canUpgrade(data, c))).slice(0, op.count || 1);
        cands.forEach(c => { c.up = true; out.log.push(`Upgraded ${data.cards[c.id].name}`); });
        break;
      }
      case 'relic': {
        const id = op.id || randomRelic(run, data, op.rarity);
        if (id) { gainRelic(run, data, id); out.log.push(`Gained relic: ${data.relics[id].name}`); }
        else { run.gold += 50; out.log.push('+50 Tips'); }
        break;
      }
      case 'loseRelic': {
        const starter = data.characters[run.character].relic;
        const cands = run.relics.filter(r => r !== starter);
        if (cands.length) {
          const r = rng.pick(cands);
          run.relics = run.relics.filter(x => x !== r);
          out.log.push(`Lost relic: ${data.relics[r].name}`);
        }
        break;
      }
      case 'drink': {
        const id = op.id || randomDrink(run, data);
        if (gainDrink(run, id)) out.log.push(`Got a ${data.drinks[id].name}`);
        else out.log.push('No room for another drink');
        break;
      }
      case 'drinkSlot': for (let i = 0; i < op.value; i++) run.drinks.push(null); break;
      case 'chance':
        if (rng.chance(op.p)) { applyRunOps(run, data, op.then, out); if (op.thenText) out.text = op.thenText; }
        else { applyRunOps(run, data, op.else, out); if (op.elseText) out.text = op.elseText; }
        break;
      case 'removeCard': out.pending.push({ type: 'remove', count: op.count || 1 }); break;
      case 'upgradeCard': out.pending.push({ type: 'upgrade', count: op.count || 1 }); break;
      case 'fight': out.pending.push({ type: 'fight', group: op.group, kind: op.kind || 'gig' }); break;
    }
  }
  return out;
}

export function restHeal(run) {
  return Math.floor(run.maxHp * 0.3) + (run.relics.includes('stage_lamp') ? 15 : 0);
}

export function advanceEra(run, data) {
  run.era++;
  run.pos = null;
  run.eraFights = 0;
  run.lastEncounter = null;
  run.hp = run.maxHp;
  run.map = generateMap(rngFor(run));
}

// ---------- persistence ----------
export function saveRun(run) {
  try { syncRng(run); localStorage.setItem(SAVE_KEY, JSON.stringify(run)); } catch (e) { /* storage unavailable */ }
}
export function loadRun() {
  try { const s = localStorage.getItem(SAVE_KEY); return s ? JSON.parse(s) : null; } catch (e) { return null; }
}
export function clearRun() {
  try { localStorage.removeItem(SAVE_KEY); } catch (e) { /* ignore */ }
}
