// Combat engine. Pure logic: no DOM. The UI subscribes via on() for animation/sound events.
import { cardDef, needsTarget, chordsOf } from './cards.js';

export const HAND_SIZE = 5;
export const MAX_HAND = 10;
const DECAYING = ['flat', 'offbeat', 'shaky', 'inspired'];

export class Combat {
  constructor({ run, data, rng, group, kind }) {
    this.run = run;
    this.data = data;
    this.rng = rng;
    this.kind = kind || 'gig';
    this.listeners = [];
    this.uidSeq = 1_000_000;
    this.player = { isPlayer: true, name: 'You', hp: run.hp, maxHp: run.maxHp, block: 0, statuses: {}, energy: 0 };
    this.drawPile = rng.shuffle(run.deck.map(c => ({ uid: c.uid, id: c.id, up: c.up })));
    this.hand = [];
    this.discardPile = [];
    this.exhaustPile = [];
    this.enemies = [];
    this.enemySeq = 0;
    group.forEach(id => this.spawn(id));
    this.turn = 0;
    this.progression = [];
    this.lastPlayed = null;
    this.turnarounds = 0;
    this.over = false;
    this.result = null;
    this.phase = 'start';
  }

  // ---------- plumbing ----------
  on(fn) { this.listeners.push(fn); }
  emit(type, payload = {}) { const ev = { type, ...payload }; this.listeners.forEach(l => l(ev)); }
  has(relic) { return this.run.relics.includes(relic); }
  st(ent, id) { return ent.statuses[id] || 0; }
  tid(ent) { return ent.isPlayer ? 'player' : ent.uid; }
  alive() { return this.enemies.filter(e => !e.dead); }
  randomEnemy() { const a = this.alive(); return a.length ? this.rng.pick(a) : null; }
  def(inst) { return cardDef(this.data, inst); }

  baseEnergy() {
    return 3 + this.run.relics.reduce((s, r) => s + (this.data.relics[r]?.energy || 0), 0);
  }

  // ---------- enemies ----------
  spawn(id) {
    const def = this.data.enemies[id];
    if (!def) throw new Error('Unknown enemy: ' + id);
    const hp = Array.isArray(def.hp) ? this.rng.int(def.hp[0], def.hp[1]) : def.hp;
    const e = {
      uid: 'e' + (++this.enemySeq), id, name: def.name, def,
      hp, maxHp: hp, block: 0, statuses: { ...(def.statuses || {}) },
      history: [], cycleIdx: 0, intent: null, intentId: null, dead: false, minion: !!def.minion,
    };
    this.enemies.push(e);
    this.chooseIntent(e);
    return e;
  }

  moveValid(e, mid) {
    const m = e.def.moves[mid];
    if (m.requires === 'summonRoom') {
      const ids = m.effects.filter(x => x.type === 'summon').flatMap(x => x.enemies);
      return this.alive().length < 5 && ids.some(id => !this.alive().some(a => a.id === id));
    }
    return true;
  }

  chooseIntent(e) {
    const def = e.def;
    let mid = null;
    if (e.history.length === 0 && def.opening && this.moveValid(e, def.opening)) {
      mid = def.opening;
    } else if (def.pattern === 'cycle') {
      const cyc = def.cycle || Object.keys(def.moves);
      for (let k = 0; k < cyc.length; k++) {
        const cand = cyc[(e.cycleIdx + k) % cyc.length];
        if (this.moveValid(e, cand)) { mid = cand; e.cycleIdx = (e.cycleIdx + k + 1) % cyc.length; break; }
      }
    }
    if (!mid) {
      const ids = Object.keys(def.moves).filter(id => id !== def.opening && this.moveValid(e, id));
      const maxRep = def.maxRepeat || 2;
      const last = e.history.slice(-maxRep);
      let pool = ids.filter(id => !(last.length === maxRep && last.every(h => h === id)));
      if (!pool.length) pool = ids.length ? ids : Object.keys(def.moves);
      mid = this.rng.weighted(pool, id => def.moves[id].weight || 1);
    }
    e.intentId = mid;
    e.intent = def.moves[mid];
  }

  intentInfo(e) {
    const m = e.intent;
    if (!m) return null;
    const kinds = [];
    const add = k => { if (!kinds.includes(k)) kinds.push(k); };
    let dmg = null, times = 0;
    for (const op of m.effects) {
      if (op.type === 'damage') { add('attack'); dmg = this.enemyHit(e, op.value); times += op.times || 1; }
      else if (op.type === 'block') add('defend');
      else if (op.type === 'apply') add(op.target === 'player' ? 'debuff' : 'buff');
      else if (op.type === 'addCard' || op.type === 'steal') add('debuff');
      else if (op.type === 'summon') add('summon');
      else if (op.type === 'heal') add('buff');
    }
    return { name: m.name, kinds, dmg, times };
  }

  // ---------- damage math ----------
  mitigate(d, target) {
    if (!target) return d;
    if (this.st(target, 'veil')) d = Math.min(d, 1);
    const al = this.st(target, 'aloof');
    if (al) d = Math.max(0, d - al);
    return d;
  }
  playerHit(base, target, swingMult = 1, raw = false) {
    let d = base;
    if (!raw) {
      d += this.st(this.player, 'swing') * swingMult;
      if (this.st(this.player, 'flat')) d = Math.floor(d * 0.75);
    }
    if (target && this.st(target, 'offbeat')) d = Math.floor(d * 1.5);
    return this.mitigate(Math.max(0, d), target);
  }
  enemyHit(e, base) {
    let d = base + this.st(e, 'swing');
    if (this.st(e, 'flat')) d = Math.floor(d * 0.75);
    if (this.st(this.player, 'offbeat')) d = Math.floor(d * 1.5);
    return Math.max(0, d);
  }
  blockFor(base) {
    let b = base + this.st(this.player, 'cool');
    if (this.st(this.player, 'shaky')) b = Math.floor(b * 0.75);
    return Math.max(0, b);
  }

  damageEnemy(e, amt, { attack = true } = {}) {
    if (e.dead) return false;
    const blocked = Math.min(e.block, amt);
    e.block -= blocked;
    const dealt = amt - blocked;
    e.hp -= dealt;
    this.run.stats.damageDealt = (this.run.stats.damageDealt || 0) + dealt;
    this.emit('hit', { target: e.uid, amount: dealt, blocked });
    if (e.hp <= 0) { this.killEnemy(e); return true; }
    if (attack && this.st(e, 'sass')) this.damagePlayer(this.st(e, 'sass'), { thorns: true });
    return false;
  }

  killEnemy(e) {
    e.hp = 0;
    e.dead = true;
    e.statuses = {};
    this.emit('death', { target: e.uid });
    if (!this.alive().some(a => !a.minion)) {
      for (const m of this.alive()) { m.dead = true; this.emit('flee', { target: m.uid }); }
    }
    this.checkEnd();
  }

  damagePlayer(amt, { source = null, thorns = false, unblockable = false } = {}) {
    const p = this.player;
    let blocked = 0;
    if (!unblockable) { blocked = Math.min(p.block, amt); p.block -= blocked; }
    const dealt = amt - blocked;
    p.hp -= dealt;
    this.emit('hit', { target: 'player', amount: dealt, blocked });
    if (source && !thorns && !source.dead && this.st(p, 'sass')) this.damageEnemy(source, this.st(p, 'sass'), { attack: false });
    if (p.hp <= 0) this.playerDown();
  }

  playerDown() {
    const p = this.player;
    if (this.has('second_wind') && !this.run.flags.secondWindUsed) {
      this.run.flags.secondWindUsed = true;
      p.hp = Math.floor(p.maxHp / 2);
      this.emit('relic', { id: 'second_wind' });
      this.emit('heal', { target: 'player', amount: p.hp });
      return;
    }
    p.hp = 0;
    this.checkEnd();
  }

  heal(ent, v) {
    const before = ent.hp;
    ent.hp = Math.min(ent.maxHp, ent.hp + v);
    if (ent.hp > before) this.emit('heal', { target: this.tid(ent), amount: ent.hp - before });
  }

  checkEnd() {
    if (this.over) return;
    if (this.player.hp <= 0) {
      this.over = true; this.result = 'lose'; this.run.hp = 0;
      this.emit('end', { result: 'lose' });
    } else if (!this.alive().length) {
      this.over = true; this.result = 'win';
      this.run.hp = this.player.hp;
      this.run.stats.turnarounds = (this.run.stats.turnarounds || 0) + this.turnarounds;
      this.emit('end', { result: 'win' });
    }
  }

  // ---------- statuses / block / cards ----------
  addStatus(ent, id, n) {
    if (!n || ent.dead) return;
    const sdef = this.data.statuses[id];
    if (sdef?.type === 'debuff' && n > 0 && this.st(ent, 'poise')) {
      ent.statuses.poise--;
      if (!ent.statuses.poise) delete ent.statuses.poise;
      this.emit('status', { target: this.tid(ent), id: 'poise', amount: -1, shrugged: id });
      return;
    }
    ent.statuses[id] = (ent.statuses[id] || 0) + n;
    if (ent.statuses[id] <= 0) delete ent.statuses[id];
    this.emit('status', { target: this.tid(ent), id, amount: n });
    if (ent.isPlayer && id === 'tension' && n > 0 && this.st(ent, 'dissonance')) {
      const t = this.randomEnemy();
      if (t) this.damageEnemy(t, this.mitigate(this.st(ent, 'dissonance'), t), { attack: false });
    }
  }
  decStatus(ent, id) {
    if (!ent.statuses[id]) return;
    ent.statuses[id]--;
    if (ent.statuses[id] <= 0) delete ent.statuses[id];
  }

  gainBlock(ent, base, fromCard = true) {
    const b = fromCard && ent.isPlayer ? this.blockFor(base) : Math.max(0, base);
    ent.block += b;
    this.emit('block', { target: this.tid(ent), amount: b });
  }

  drawCards(n) {
    for (let i = 0; i < n; i++) {
      if (this.hand.length >= MAX_HAND) break;
      if (!this.drawPile.length) {
        if (!this.discardPile.length) break;
        this.drawPile = this.rng.shuffle(this.discardPile);
        this.discardPile = [];
        this.emit('shuffle');
      }
      this.hand.push(this.drawPile.pop());
    }
    this.emit('draw');
  }

  addCardTo(id, to = 'hand', up = false) {
    const inst = { uid: ++this.uidSeq, id, up: !!up, temp: true };
    if (to === 'hand') {
      if (this.hand.length < MAX_HAND) this.hand.push(inst); else this.discardPile.push(inst);
    } else if (to === 'draw') {
      this.drawPile.splice(this.rng.int(0, this.drawPile.length), 0, inst);
    } else this.discardPile.push(inst);
    this.emit('addCard', { id, to });
  }

  exhaustCard(inst) {
    this.exhaustPile.push(inst);
    this.emit('exhaust', { card: inst });
    if (this.has('diamond_needle')) this.gainBlock(this.player, 3, false);
  }

  // ---------- turn flow ----------
  start() {
    for (const r of this.run.relics) {
      const rd = this.data.relics[r];
      if (rd?.combatStart) this.resolveOps(rd.combatStart, { raw: true, source: 'relic' });
    }
    this.startPlayerTurn();
  }

  startPlayerTurn() {
    if (this.over) return;
    const p = this.player;
    this.turn++;
    this.phase = 'player';
    this.cardsThisTurn = 0;
    this.attacksThisTurn = 0;
    this.skillsThisTurn = 0;
    this.firstAttackDone = false;
    if (!this.st(p, 'coolhead')) p.block = 0;
    p.energy = this.baseEnergy() + this.st(p, 'pumped');
    delete p.statuses.pumped;
    const ew = this.st(p, 'earworm');
    if (ew) { this.damagePlayer(ew, { unblockable: true }); this.decStatus(p, 'earworm'); if (this.over) return; }
    if (this.st(p, 'walking')) this.gainBlock(p, this.st(p, 'walking'), false);
    if (this.st(p, 'drive')) this.addStatus(p, 'tension', this.st(p, 'drive'));
    if (this.st(p, 'growth')) { this.addStatus(p, 'swing', this.st(p, 'growth')); this.addStatus(p, 'cool', this.st(p, 'growth')); }
    if (this.st(p, 'uptempo')) { p.energy += this.st(p, 'uptempo'); this.addCardTo('clam', 'hand'); }
    if (this.has('metronome') && this.turn % 3 === 0) { p.energy += 1; this.emit('relic', { id: 'metronome' }); }
    if (this.has('tuning_fork')) this.addStatus(p, 'tension', 1);
    let n = HAND_SIZE + this.st(p, 'modal') + (this.has('arranger') ? 1 : 0);
    if (this.turn === 1 && this.has('sheet_music')) n += 2;
    this.drawCards(n);
    this.emit('turnStart', { turn: this.turn });
  }

  costOf(def) {
    if (def.unplayable) return null;
    if (this.st(this.player, 'focus')) return 0;
    if (chordsOf(def).length && this.st(this.player, 'reharm')) return 0;
    return def.cost;
  }

  canPlay(inst) {
    if (this.phase !== 'player' || this.over) return false;
    const def = this.def(inst);
    if (def.unplayable) return false;
    return this.costOf(def) <= this.player.energy;
  }

  playCard(uid, targetUid) {
    const idx = this.hand.findIndex(c => c.uid === uid);
    if (idx < 0) return false;
    const inst = this.hand[idx];
    if (!this.canPlay(inst)) return false;
    const def = this.def(inst);
    const p = this.player;
    let target = null;
    if (needsTarget(def)) {
      target = this.enemies.find(e => e.uid === targetUid && !e.dead) || null;
      if (!target) {
        const al = this.alive();
        if (al.length === 1) target = al[0]; else return false;
      }
    }
    p.energy -= this.costOf(def);
    if (this.st(p, 'focus')) this.decStatus(p, 'focus');
    this.hand.splice(idx, 1);
    this.cardsThisTurn++;
    if (def.type === 'attack') this.attacksThisTurn++;
    if (def.type === 'skill') this.skillsThisTurn++;
    this.emit('play', { card: inst, def, target: target?.uid });

    let reps = 1;
    if (def.type === 'attack' && !this.firstAttackDone) {
      this.firstAttackDone = true;
      if (this.st(p, 'encore')) reps = 2;
      if (this.has('wah_mute')) {
        if (target) this.addStatus(target, 'flat', 1); else this.alive().forEach(e => this.addStatus(e, 'flat', 1));
      }
    }
    for (let r = 0; r < reps && !this.over; r++) {
      if (r > 0) { if (target && target.dead) break; this.emit('encore'); }
      this.resolveOps(def.effects || [], { target, def });
    }

    for (const ch of chordsOf(def)) { if (!this.over) this.advanceProgression(ch); }

    if (!this.over) {
      if (def.type === 'attack' && this.st(p, 'callresponse')) this.gainBlock(p, this.st(p, 'callresponse'), false);
      if (def.cost === 0 && this.st(p, 'bebop')) {
        for (const e of this.alive()) { this.damageEnemy(e, this.mitigate(this.st(p, 'bebop'), e), { attack: false }); if (this.over) break; }
      }
      if (def.type === 'attack' && this.has('ride_cymbal') && this.attacksThisTurn % 3 === 0) { this.addStatus(p, 'swing', 1); this.emit('relic', { id: 'ride_cymbal' }); }
      if (def.type === 'skill' && this.has('brushes') && this.skillsThisTurn % 3 === 0) { this.addStatus(p, 'cool', 1); this.emit('relic', { id: 'brushes' }); }
      for (const e of this.alive()) {
        if (def.type === 'skill' && this.st(e, 'rowdy')) this.addStatus(e, 'swing', this.st(e, 'rowdy'));
        if (this.st(e, 'breakneck') && this.cardsThisTurn % 4 === 0) {
          this.emit('enemyMove', { enemy: e.uid, name: 'Breakneck!' });
          this.damagePlayer(this.enemyHit(e, this.st(e, 'breakneck')), { source: e });
          if (this.over) break;
        }
      }
    }

    if (def.type === 'power') { /* powers leave play */ }
    else if (def.fade) this.exhaustCard(inst);
    else this.discardPile.push(inst);
    if (inst.id !== 'quote') this.lastPlayed = inst;
    this.checkEnd();
    return true;
  }

  advanceProgression(ch) {
    const p = this.player;
    if (this.st(p, 'comping')) {
      const t = this.randomEnemy();
      if (t) this.damageEnemy(t, this.mitigate(this.st(p, 'comping'), t), { attack: false });
      if (this.over) return;
    }
    if (ch === 'ii') this.progression = ['ii'];
    else if (ch === 'V') this.progression = (this.progression.length === 1 && this.progression[0] === 'ii') ? ['ii', 'V'] : [];
    else if (ch === 'I') {
      const complete = this.progression.length === 2;
      this.progression = [];
      if (complete) { this.emit('chord', { chord: ch }); this.turnaround(); return; }
    }
    this.emit('chord', { chord: ch });
  }

  turnaround() {
    const p = this.player;
    const t = this.st(p, 'tension');
    delete p.statuses.tension;
    this.turnarounds++;
    const dmg = 5 + 3 * t + (this.has('real_book') ? 8 : 0);
    this.emit('turnaround', { tension: t, damage: dmg });
    for (const e of this.alive()) {
      this.damageEnemy(e, this.playerHit(dmg, e, 0, true), { attack: false });
      if (this.over) return;
    }
    if (this.has('fake_book')) this.gainBlock(p, 6, false);
    p.energy += 1;
    this.drawCards(1);
  }

  useDrink(slot, targetUid) {
    const id = this.run.drinks[slot];
    if (!id || this.phase !== 'player' || this.over) return false;
    const def = this.data.drinks[id];
    let target = null;
    if (needsTarget(def)) {
      target = this.enemies.find(e => e.uid === targetUid && !e.dead) || null;
      if (!target) { const al = this.alive(); if (al.length === 1) target = al[0]; else return false; }
    }
    this.run.drinks[slot] = null;
    this.emit('drink', { id });
    this.resolveOps(def.effects, { target, raw: true, source: 'drink' });
    this.checkEnd();
    return true;
  }

  endPlayerTurn() {
    if (this.phase !== 'player' || this.over) return;
    const p = this.player;
    this.phase = 'enemy';
    for (const c of this.hand) {
      const d = this.def(c);
      if (d.endTurnLoseHp) { this.damagePlayer(d.endTurnLoseHp, { unblockable: true }); if (this.over) return; }
    }
    const keep = [];
    for (const c of this.hand) {
      const d = this.def(c);
      if (d.fleeting) this.exhaustCard(c);
      else if (d.sustain) keep.push(c);
      else this.discardPile.push(c);
    }
    this.hand = keep;
    if (this.st(p, 'inspired')) this.heal(p, this.st(p, 'inspired'));
    if (this.st(p, 'crescendo')) this.addStatus(p, 'swing', this.st(p, 'crescendo'));
    DECAYING.forEach(s => this.decStatus(p, s));
    this.emit('turnEnd');
    // enemy turn start: lose block, veil wears off, earworm ticks
    for (const e of this.alive()) {
      e.block = 0;
      delete e.statuses.veil;
      const ew = this.st(e, 'earworm');
      if (ew) {
        this.damageEnemy(e, ew, { attack: false });
        if (!e.dead) this.decStatus(e, 'earworm');
        if (this.over) return;
      }
    }
  }

  enemyAct(e) {
    if (e.dead || this.over) return;
    const m = e.intent;
    this.emit('enemyMove', { enemy: e.uid, name: m.name });
    for (const op of m.effects) {
      if (this.over || e.dead) break;
      this.enemyOp(e, op);
    }
    e.history.push(e.intentId);
    if (!e.dead && !this.over) {
      if (this.st(e, 'crescendo')) this.addStatus(e, 'swing', this.st(e, 'crescendo'));
      if (this.st(e, 'steady')) this.gainBlock(e, this.st(e, 'steady'), false);
      DECAYING.forEach(s => this.decStatus(e, s));
      this.chooseIntent(e);
    }
  }

  enemyOp(e, op) {
    const p = this.player;
    switch (op.type) {
      case 'damage':
        for (let i = 0; i < (op.times || 1); i++) {
          if (this.over || e.dead) return;
          this.damagePlayer(this.enemyHit(e, op.value), { source: e });
        }
        break;
      case 'block': {
        const tg = op.target === 'allies' ? this.alive() : [e];
        tg.forEach(t => this.gainBlock(t, op.value, false));
        break;
      }
      case 'apply': {
        const tg = op.target === 'player' ? [p] : op.target === 'allies' ? this.alive() : [e];
        tg.forEach(t => this.addStatus(t, op.status, op.value));
        break;
      }
      case 'addCard':
        for (let i = 0; i < (op.count || 1); i++) this.addCardTo(op.card, op.to || 'discard');
        break;
      case 'summon':
        for (const id of op.enemies) {
          if (this.alive().length >= 5) break;
          if (!this.alive().some(a => a.id === id)) { const s = this.spawn(id); this.emit('summon', { target: s.uid }); }
        }
        break;
      case 'heal': {
        const tg = op.target === 'allies' ? this.alive() : [e];
        tg.forEach(t => this.heal(t, op.value));
        break;
      }
      case 'steal': {
        const amt = Math.min(this.run.gold, op.value);
        this.run.gold -= amt;
        this.emit('steal', { enemy: e.uid, amount: amt });
        break;
      }
    }
  }

  // Run every enemy in sequence (used by tests; the UI paces this itself).
  runEnemyPhase() {
    this.endPlayerTurn();
    for (const e of this.alive().slice()) { if (this.over) break; this.enemyAct(e); }
    if (!this.over) this.startPlayerTurn();
  }

  // ---------- effect resolution ----------
  statValue(stat) {
    const p = this.player;
    switch (stat) {
      case 'tension': return this.st(p, 'tension');
      case 'groove': return p.block;
      case 'cardsPlayed': return this.cardsThisTurn;
      case 'handSize': return this.hand.length;
      case 'swing': return this.st(p, 'swing');
    }
    return 0;
  }

  checkCond(c, ctx) {
    const p = this.player;
    if (c.targetHas) return !!(ctx.target && !ctx.target.dead && this.st(ctx.target, c.targetHas) > 0);
    if (c.selfHas) return this.st(p, c.selfHas) >= (c.min || 1);
    if (c.hpBelow) return p.hp <= p.maxHp * c.hpBelow;
    return false;
  }

  resolveOps(ops, ctx) {
    for (const op of ops) { if (this.over) return; this.resolveOp(op, ctx); }
  }

  targetsFor(mode, ctx) {
    if (mode === 'all') return this.alive();
    if (mode === 'random') { const r = this.randomEnemy(); return r ? [r] : []; }
    if (mode === 'self') return [this.player];
    return ctx.target && !ctx.target.dead ? [ctx.target] : [];
  }

  resolveOp(op, ctx) {
    const p = this.player;
    switch (op.type) {
      case 'damage': {
        const base = (op.value || 0) + (op.bonusPer ? this.statValue(op.bonusPer.stat) * op.bonusPer.value : 0);
        const times = op.timesPer ? this.statValue(op.timesPer) * (op.times || 1) : (op.times || 1);
        for (let i = 0; i < times; i++) {
          const targets = this.targetsFor(op.target || 'enemy', ctx);
          if (!targets.length) break;
          for (const t of targets) {
            const killed = this.damageEnemy(t, this.playerHit(base, t, op.swingMult || 1, !!ctx.raw));
            if (killed && op.onKill && !this.over) this.resolveOps(op.onKill, ctx);
            if (this.over) return;
          }
        }
        break;
      }
      case 'block': {
        const v = op.value + (op.bonusPer ? this.statValue(op.bonusPer.stat) * op.bonusPer.value : 0);
        this.gainBlock(p, v, !ctx.raw);
        break;
      }
      case 'draw': this.drawCards(op.value); break;
      case 'energy': p.energy += op.value; this.emit('energy', { amount: op.value }); break;
      case 'nextEnergy': this.addStatus(p, 'pumped', op.value); break;
      case 'apply':
        for (const t of this.targetsFor(op.target || 'enemy', ctx)) this.addStatus(t, op.status, op.value);
        break;
      case 'tension': this.addStatus(p, 'tension', op.value); break;
      case 'doubleTension': this.addStatus(p, 'tension', this.st(p, 'tension')); break;
      case 'release': {
        const t = this.st(p, 'tension');
        delete p.statuses.tension;
        const per = op.per + (this.has('golden_reed') ? 2 : 0);
        const base = op.base + per * t;
        this.emit('release', { tension: t });
        for (const tg of this.targetsFor(op.target || 'enemy', ctx)) {
          this.damageEnemy(tg, this.playerHit(base, tg, 1, !!ctx.raw));
          if (this.over) return;
        }
        break;
      }
      case 'heal': this.heal(p, op.value); break;
      case 'loseHp': this.damagePlayer(op.value, { unblockable: true }); break;
      case 'addCard':
        for (let i = 0; i < (op.count || 1); i++) this.addCardTo(op.card, op.to || 'hand', op.up);
        break;
      case 'copyLast':
        if (this.lastPlayed) this.addCardTo(this.lastPlayed.id, 'hand', op.upgrade || this.lastPlayed.up);
        break;
      case 'cond':
        if (this.checkCond(op.if, ctx)) this.resolveOps(op.then || [], ctx);
        else if (op.else) this.resolveOps(op.else, ctx);
        break;
      case 'gold': this.run.gold = Math.max(0, this.run.gold + op.value); break;
    }
  }
}
