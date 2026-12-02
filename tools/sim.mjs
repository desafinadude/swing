// Headless run simulator: plays full runs with a simple bot to catch crashes and eyeball balance.
// Usage: node tools/sim.mjs [runs=200] [character|all]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Combat } from '../js/combat.js';
import { cardDef, needsTarget, canUpgrade } from '../js/cards.js';
import * as R from '../js/run.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const load = f => JSON.parse(fs.readFileSync(path.join(root, 'data', f + '.json'), 'utf8'));
const data = {
  cards: load('cards'), enemies: load('enemies'), relics: load('relics'), drinks: load('drinks'),
  events: load('events'), eras: load('eras'), characters: load('characters'), statuses: load('statuses'),
};

// --- data integrity checks ---
const problems = [];
const checkOps = (ops, where) => (ops || []).forEach(op => {
  if (op.type === 'apply' && !data.statuses[op.status]) problems.push(`${where}: unknown status ${op.status}`);
  if (op.type === 'addCard' && op.card && !data.cards[op.card]) problems.push(`${where}: unknown card ${op.card}`);
  if (op.type === 'summon') op.enemies.forEach(e => { if (!data.enemies[e]) problems.push(`${where}: unknown enemy ${e}`); });
  if (op.type === 'fight') op.group.forEach(e => { if (!data.enemies[e]) problems.push(`${where}: unknown enemy ${e}`); });
  checkOps(op.then, where); checkOps(op.else, where); checkOps(op.onKill, where);
});
for (const [id, c] of Object.entries(data.cards)) { checkOps(c.effects, 'card ' + id); if (c.upgrade) checkOps(c.upgrade.effects, 'card+ ' + id); }
for (const [id, e] of Object.entries(data.enemies)) {
  for (const [mid, m] of Object.entries(e.moves)) checkOps(m.effects, `enemy ${id}.${mid}`);
  (e.cycle || []).concat(e.opening ? [e.opening] : []).forEach(m => { if (!e.moves[m]) problems.push(`enemy ${id}: missing move ${m}`); });
}
for (const [id, r] of Object.entries(data.relics)) { checkOps(r.combatStart, 'relic ' + id); checkOps(r.onPickup, 'relic ' + id); }
for (const [id, d] of Object.entries(data.drinks)) checkOps(d.effects, 'drink ' + id);
for (const [id, ev] of Object.entries(data.events)) ev.choices.forEach((ch, i) => checkOps(ch.effects, `event ${id}[${i}]`));
for (const era of data.eras) {
  const groups = [...Object.values(era.encounters).flat(), era.boss];
  groups.forEach(g => g.forEach(e => { if (!data.enemies[e]) problems.push(`era ${era.id}: unknown enemy ${e}`); }));
}
for (const [id, ch] of Object.entries(data.characters)) {
  ch.deck.forEach(c => { if (!data.cards[c]) problems.push(`char ${id}: unknown card ${c}`); });
  if (!data.relics[ch.relic]) problems.push(`char ${id}: unknown relic`);
}
if (problems.length) { console.error('DATA PROBLEMS:\n' + problems.join('\n')); process.exit(1); }

// --- bot ---
function scoreCard(c, def) {
  let s = 0;
  if (def.type === 'power') s += 50;
  if (def.chord) s += 20 + (def.chord === 'ii' ? 3 : def.chord === 'V' ? 2 : 1);
  if (def.effects.some(e => e.type === 'release')) s += c.st(c.player, 'tension') * 2 - 5;
  if (def.type === 'attack') s += 10;
  const incoming = c.alive().reduce((t, e) => { const i = c.intentInfo(e); return t + (i.dmg ? i.dmg * i.times : 0); }, 0);
  if (def.effects.some(e => e.type === 'block') && incoming > c.player.block) s += 15;
  if (def.cost === 0) s += 5;
  return s + Math.random() * 4;
}

function fight(run, group, kind) {
  const rng = R.rngFor(run);
  const c = new Combat({ run, data, rng, group, kind });
  c.start();
  let guard = 0;
  while (!c.over && guard++ < 200) {
    if (run.drinks.some(Boolean) && (c.player.hp < c.player.maxHp * 0.4 || kind === 'boss')) {
      const slot = run.drinks.findIndex(Boolean);
      c.useDrink(slot, c.alive()[0]?.uid);
    }
    let played = true, inner = 0;
    while (played && !c.over && inner++ < 50) {
      played = false;
      const opts = c.hand.filter(h => c.canPlay(h)).map(h => ({ h, def: cardDef(data, h) }));
      opts.sort((a, b) => scoreCard(c, b.def) - scoreCard(c, a.def));
      for (const { h, def } of opts) {
        const tgt = needsTarget(def) ? c.alive().reduce((a, b) => (a.hp < b.hp ? a : b)) : null;
        if (c.playCard(h.uid, tgt?.uid)) { played = true; break; }
      }
    }
    if (!c.over) c.runEnemyPhase();
  }
  if (!c.over) throw new Error('combat did not finish: ' + group.join(','));
  return c;
}

function simulate(charId) {
  const run = R.newRun(data, charId);
  let deathBy = null;
  outer: while (true) {
    const reach = R.reachableNodes(run);
    const rng = R.rngFor(run);
    const hpPct = run.hp / run.maxHp;
    const pref = { gig: 3, event: 2.5, shop: run.gold > 120 ? 4 : 1, rest: hpPct < 0.5 ? 6 : 1.5, elite: hpPct > 0.7 ? 2 : 0.2, treasure: 3, boss: 1 };
    const pos = rng.weighted(reach, p => pref[R.nodeAt(run, p).type] || 1);
    run.pos = pos;
    run.floor++;
    const node = R.nodeAt(run, pos);
    let combatKind = null, group = null;
    if (['gig', 'elite', 'boss'].includes(node.type)) { combatKind = node.type; group = R.pickEncounter(run, data, node.type); }
    else if (node.type === 'rest') {
      if (run.hp < run.maxHp * 0.55 && !run.relics.includes('steinway')) R.healRun(run, R.restHeal(run));
      else { const c = run.deck.find(x => canUpgrade(data, x)); if (c) c.up = true; }
    } else if (node.type === 'treasure') {
      R.gainRelic(run, data, R.randomRelic(run, data)); run.gold += rng.int(20, 40);
    } else if (node.type === 'shop') {
      const shop = R.makeShop(run, data);
      for (const it of shop.cards) if (run.gold >= it.price + 40 && data.cards[it.id].rarity !== 'common') { run.gold -= it.price; R.addCard(run, it.id); }
      if (run.gold >= shop.removePrice) { const s = run.deck.find(x => x.id === 'riff' || x.id === 'layback'); if (s) { run.gold -= shop.removePrice; R.removeCard(run, s.uid); run.removeCost += 25; } }
    } else if (node.type === 'event') {
      const ev = data.events[R.pickEvent(run, data)];
      const choices = ev.choices.filter(ch => R.choiceAvailable(run, ch));
      const ch = rng.pick(choices);
      const out = R.applyRunOps(run, data, ch.effects);
      for (const p of out.pending) {
        if (p.type === 'remove') { const s = run.deck.find(x => x.id === 'riff'); if (s) R.removeCard(run, s.uid); }
        if (p.type === 'upgrade') { const s = run.deck.find(x => canUpgrade(data, x)); if (s) s.up = true; }
        if (p.type === 'fight') { combatKind = p.kind; group = p.group; }
      }
    }
    if (combatKind) {
      const c = fight(run, group, combatKind);
      if (c.result === 'lose') { deathBy = `${data.eras[run.era].id}:${group.join('+')}`; break outer; }
      if (run.relics.includes('diner_coffee')) R.healRun(run, 6);
      const rw = R.combatRewards(run, data, combatKind);
      run.gold += rw.gold;
      if (rw.drink) R.gainDrink(run, rw.drink);
      if (rw.relic) R.gainRelic(run, data, rw.relic);
      const rank = { rare: 3, uncommon: 2, common: 1 };
      const best = rw.cards.slice().sort((a, b) => rank[data.cards[b.id].rarity] - rank[data.cards[a.id].rarity])[0];
      if (best && (run.deck.length < 18 || rank[data.cards[best.id].rarity] > 1)) R.addCard(run, best.id, best.up);
      if (rw.bossRelics?.length) R.gainRelic(run, data, rw.bossRelics[0]);
      if (combatKind === 'boss') {
        if (run.era === data.eras.length - 1) return { won: true, era: run.era, floor: run.floor };
        R.advanceEra(run, data);
      }
    }
  }
  return { won: false, era: run.era, floor: run.floor, deathBy };
}

const N = +(process.argv[2] || 200);
const which = process.argv[3] || 'all';
const chars = which === 'all' ? Object.keys(data.characters) : [which];
for (const ch of chars) {
  const eraReached = Array(data.eras.length).fill(0);
  const deaths = {};
  let wins = 0, floors = 0;
  for (let i = 0; i < N; i++) {
    const r = simulate(ch);
    if (r.won) wins++;
    eraReached[r.era]++;
    floors += r.floor;
    if (r.deathBy) deaths[r.deathBy] = (deaths[r.deathBy] || 0) + 1;
  }
  const top = Object.entries(deaths).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, v]) => `${k}=${v}`).join(', ');
  console.log(`${ch.padEnd(8)} wins ${wins}/${N}  avg floor ${(floors / N).toFixed(1)}  ended in era: ${eraReached.join('/')}`);
  console.log(`         top killers: ${top}`);
}
