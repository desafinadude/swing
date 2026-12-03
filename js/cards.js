// Card definitions helpers + rules-text generation from effect data.

export function cardDef(data, inst) {
  const base = data.cards[inst.id];
  if (!base) throw new Error('Unknown card: ' + inst.id);
  if (inst.up && base.upgrade) return { ...base, ...base.upgrade, id: inst.id, upgraded: true, name: base.name + '+' };
  return { ...base, id: inst.id, upgraded: !!inst.up };
}

export function canUpgrade(data, inst) {
  return !inst.up && !!data.cards[inst.id]?.upgrade;
}

function opsNeedTarget(ops) {
  return (ops || []).some(op => {
    if (op.type === 'damage' || op.type === 'release') return (op.target || 'enemy') === 'enemy';
    if (op.type === 'apply') return op.target === 'enemy';
    if (op.type === 'cond') return !!op.if?.targetHas || opsNeedTarget(op.then) || opsNeedTarget(op.else);
    return false;
  });
}
export function needsTarget(def) { return opsNeedTarget(def.effects); }

export function chordsOf(def) {
  if (!def.chord) return [];
  return Array.isArray(def.chord) ? def.chord : [def.chord];
}

const STAT = {
  tension: 'Tension', groove: 'Groove', cardsPlayed: 'card played this turn',
  handSize: 'card in your hand', swing: 'Swing',
};

function fmt(base, fn, kind = '') {
  const v = fn ? fn(base) : base;
  const mod = v === base ? '' : v > base ? ' buffed' : ' nerfed';
  return `<b class="n${kind ? ' n-' + kind : ''}${mod}">${v}</b>`;
}
const n = v => `<b class="n">${v}</b>`;

function tgtText(target) {
  if (target === 'all') return ' to ALL enemies';
  if (target === 'random') return ' to a random enemy';
  return '';
}

function sName(data, id) { return data.statuses[id]?.name || id; }

function opText(op, data, mods) {
  switch (op.type) {
    case 'damage': {
      const t = tgtText(op.target);
      let s;
      if (op.value === 0 && op.bonusPer) {
        if (op.bonusPer.stat === 'groove') s = `Deal damage equal to your Groove${t}`;
        else s = `Deal ${op.bonusPer.value} damage${t} for each ${STAT[op.bonusPer.stat]}`;
      } else {
        s = `Deal ${fmt(op.value, mods.dmg && (b => mods.dmg(b, op.swingMult || 1)), 'dmg')} damage${t}`;
        if (op.bonusPer) s += ` (+${op.bonusPer.value} per ${STAT[op.bonusPer.stat]})`;
      }
      if (op.timesPer) s += ` once for each ${STAT[op.timesPer]}`;
      else if (op.times > 1) s += op.times === 2 ? ' twice' : ` ${op.times} times`;
      s += '.';
      if (op.swingMult) s += ` Swing counts ${op.swingMult} times.`;
      if (op.onKill) s += ` If this defeats an enemy: ${opsText(op.onKill, data, mods).join(' ')}`;
      return s;
    }
    case 'block': {
      let s = `Gain ${fmt(op.value, mods.blk, 'blk')} Groove`;
      if (op.bonusPer) s += ` (+${op.bonusPer.value} per ${STAT[op.bonusPer.stat]})`;
      return s + '.';
    }
    case 'draw': return `Draw ${n(op.value)} card${op.value > 1 ? 's' : ''}.`;
    case 'energy': return `Gain ${n(op.value)} Breath.`;
    case 'nextEnergy': return `Next turn, gain ${n(op.value)} Breath.`;
    case 'tension': return `Gain ${n(op.value)} Tension.`;
    case 'doubleTension': return 'Double your Tension.';
    case 'heal': return `Heal ${n(op.value)} Soul.`;
    case 'loseHp': return `Lose ${op.value} Soul.`;
    case 'release': {
      const t = op.target === 'all' ? ' to ALL enemies' : '';
      return `Release: deal ${fmt(op.base, null, 'dmg')} damage${t}, +${n(op.per)} per Tension.`;
    }
    case 'apply': {
      const st = data.statuses[op.status];
      if (op.target === 'self') {
        if (st?.grant) return st.grant.replaceAll('{n}', n(op.value));
        return `Gain ${n(op.value)} ${sName(data, op.status)}.`;
      }
      if (op.target === 'all') return `Apply ${n(op.value)} ${sName(data, op.status)} to ALL enemies.`;
      if (op.target === 'random') return `Apply ${n(op.value)} ${sName(data, op.status)} to a random enemy.`;
      return `Apply ${n(op.value)} ${sName(data, op.status)}.`;
    }
    case 'addCard': {
      const c = data.cards[op.card];
      const n = op.count || 1;
      const where = op.to === 'draw' ? 'your draw pile' : op.to === 'discard' ? 'your discard pile' : 'your hand';
      return `Add ${n > 1 ? n + ' ' : 'a '}${c ? c.name : op.card}${op.up ? '+' : ''} to ${where}.`;
    }
    case 'copyLast': return `Add a copy of the last card you played to your hand${op.upgrade ? ' and upgrade it' : ''}.`;
    case 'cond': {
      let c = '';
      if (op.if.targetHas) c = `If the enemy is ${sName(data, op.if.targetHas)}`;
      else if (op.if.selfHas) c = `If you have ${op.if.min || 1}+ ${sName(data, op.if.selfHas)}`;
      else if (op.if.hpBelow) c = `If your Soul is at or below ${Math.round(op.if.hpBelow * 100)}%`;
      const then = opsText(op.then, data, mods).join(' ').replace(/\.$/, '');
      return `${c}: ${then.charAt(0).toLowerCase() + then.slice(1)}.`;
    }
    default: return '';
  }
}

function opsText(ops, data, mods) { return (ops || []).map(o => opText(o, data, mods)).filter(Boolean); }

// mods: { dmg(base, swingMult) -> number, blk(base) -> number } for live in-combat numbers
export function describeCard(def, data, mods = {}) {
  if (def.text) return def.text;
  const lines = [];
  if (def.unplayable) lines.push('<i>Unplayable.</i>');
  const chords = chordsOf(def);
  if (chords.length) lines.push(`<span class="kw">Chord ${chords.join(' → ')}.</span>`);
  lines.push(...opsText(def.effects, data, mods));
  // Drop the duplicate sentence when a cond repeats damage etc. (keeps text short)
  if (def.endTurnLoseHp) lines.push(`If this is in your hand at end of turn, lose ${def.endTurnLoseHp} Soul.`);
  if (def.sustain) lines.push('<span class="kw">Sustain.</span>');
  if (def.fleeting) lines.push('<span class="kw">Fleeting.</span>');
  if (def.fade) lines.push('<span class="kw">Fade.</span>');
  if (def.type === 'power') lines.push('<span class="kw-note">Stays active all gig.</span>');
  return chipify(lines.join(' '), data);
}

// Core terms with icons, so the same idea always looks the same on cards, tooltips and help.
export const TERMS = {
  Groove: { icon: '🛡️', cls: 'blk' }, Breath: { icon: '💨', cls: 'breath' }, Soul: { icon: '❤️', cls: 'soul' },
  Release: { icon: '💥', cls: 'dmg' }, Turnaround: { icon: '🔄', cls: 'chord' }, Chord: { icon: '🎼', cls: 'chord' },
  Fade: { icon: '🌫️', cls: 'meta' }, Sustain: { icon: '⏸️', cls: 'meta' }, Fleeting: { icon: '🍃', cls: 'meta' },
};
let chipRe = null, chipMap = null;
export function termInfo(word, data) {
  if (TERMS[word]) return TERMS[word];
  const st = Object.values(data.statuses).find(x => x.name === word);
  return st ? { icon: st.icon, cls: st.type } : null;
}
export function chipify(html, data) {
  if (!chipRe) {
    chipMap = {};
    for (const [w, v] of Object.entries(TERMS)) chipMap[w] = v;
    for (const st of Object.values(data.statuses)) chipMap[st.name] = { icon: st.icon, cls: st.type };
    const words = Object.keys(chipMap).sort((a, b) => b.length - a.length).map(w => w.replace(/[.*+?^${}()|[\]\\&]/g, '\\$&'));
    chipRe = new RegExp(`(^|[^A-Za-z])(${words.join('|')})(?![A-Za-z])`, 'g');
  }
  return html.split(/(<[^>]+>)/).map(seg => seg.startsWith('<') ? seg
    : seg.replace(chipRe, (m, pre, w) => `${pre}<span class="chip c-${chipMap[w].cls}">${chipMap[w].icon}${w}</span>`)).join('');
}

export function describeOps(ops, data) { return opsText(ops, data, {}).join(' '); }

export const GLOSSARY = {
  Groove: 'Blocks incoming damage. Lost at the start of your next turn.',
  Breath: 'Spent to play cards. Refills every turn.',
  Soul: 'Your health. Hit 0 and the gig is over.',
  Tension: 'Built-up harmonic tension. Release cards and Turnarounds convert it to damage.',
  Release: 'Consumes all your Tension to deal damage.',
  Chord: 'Play ii, then V, then I chord cards (in order, any time, other cards in between are fine) to trigger a Turnaround.',
  Turnaround: 'Completing ii → V → I: deal 5 + 3 per Tension to ALL enemies (consumes Tension), gain 1 Breath and draw 1.',
  Fade: 'Removed from play for the rest of the gig after use.',
  Sustain: 'Stays in your hand at the end of your turn.',
  Fleeting: 'If this is in your hand at the end of your turn, it Fades.',
  Unplayable: 'Cannot be played.',
};

export function keywordsFor(def, data) {
  const keys = new Set();
  const text = describeCard(def, data);
  for (const k of Object.keys(GLOSSARY)) if (text.includes(k)) keys.add(k);
  if (chordsOf(def).length) { keys.add('Chord'); keys.add('Turnaround'); }
  const statuses = [];
  const walk = ops => (ops || []).forEach(o => {
    if (o.type === 'apply' && !statuses.includes(o.status)) statuses.push(o.status);
    if (o.then) walk(o.then);
    if (o.onKill) walk(o.onKill);
  });
  walk(def.effects);
  for (const [id, st] of Object.entries(data.statuses)) if (text.includes(st.name) && !statuses.includes(id)) statuses.push(id);
  return { keys: [...keys], statuses };
}
