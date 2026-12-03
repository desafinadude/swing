// Background music. Each era either plays a real audio file (eras.json "music", theme.json title.music)
// or, until those exist, a generated placeholder groove: bass + drums + comping in that era's style.
import { audioOut, isMuted, onUnlock, onMuteChange } from './audio.js';

// Chords written in C; transposed by the style's key. Each bar lists 1 or 2 chords.
const STYLES = {
  title:   { tempo: 104, swing: 0.64, key: -2, bass: 'walk', drums: 'brushes', comp: 'sparse',
             bars: [['C6'], ['A7'], ['Dm7'], ['G7'], ['Em7'], ['A7'], ['Dm7'], ['G7']] },
  dixie:   { tempo: 176, swing: 0.6, key: -2, bass: 'two', drums: 'dixie', comp: 'banjo',
             bars: [['C'], ['C'], ['C'], ['C7'], ['F'], ['F'], ['C'], ['C'], ['G7'], ['F'], ['C'], ['G7']] },
  swing:   { tempo: 152, swing: 0.66, key: 3, bass: 'walk', drums: 'swing', comp: 'charleston',
             bars: [['C6'], ['A7'], ['Dm7'], ['G7'], ['C6'], ['A7'], ['Dm7'], ['G7'], ['E7'], ['E7'], ['A7'], ['A7'], ['D7'], ['D7'], ['Dm7'], ['G7']] },
  bebop:   { tempo: 238, swing: 0.6, key: 5, bass: 'walk', drums: 'bebop', comp: 'bebop',
             bars: [['C6', 'Am7'], ['Dm7', 'G7'], ['Em7', 'A7'], ['Dm7', 'G7'], ['C7'], ['F6', 'Fm6'], ['Em7', 'A7'], ['Dm7', 'G7']] },
  hardbop: { tempo: 128, swing: 0.68, key: -4, bass: 'walk', drums: 'hardbop', comp: 'stabs',
             bars: [['Cm7'], ['Cm7'], ['Cm7'], ['Cm7'], ['Fm7'], ['Fm7'], ['Cm7'], ['Cm7'], ['Ab7'], ['G7'], ['Cm7'], ['G7']] },
  cool:    { tempo: 96, swing: 0.62, key: 2, bass: 'walk', drums: 'brushes', comp: 'sparse',
             bars: [['Dm9'], ['Dm9'], ['Dm9'], ['Dm9'], ['Dm9'], ['Dm9'], ['Dm9'], ['Dm9'], ['Ebm9'], ['Ebm9'], ['Ebm9'], ['Ebm9'], ['Dm9'], ['Dm9'], ['Dm9'], ['Dm9']] },
};

const NOTE = { C: 0, Db: 1, D: 2, Eb: 3, E: 4, F: 5, Gb: 6, G: 7, Ab: 8, A: 9, Bb: 10, B: 11 };
const QUAL = { '': [0, 4, 7], '6': [0, 4, 7, 9], 'm6': [0, 3, 7, 9], '7': [0, 4, 7, 10], 'm7': [0, 3, 7, 10], 'm9': [0, 3, 7, 10, 14], 'dim7': [0, 3, 6, 9] };
function parseChord(name) {
  const m = name.match(/^([A-G]b?)(.*)$/);
  return { root: NOTE[m[1]], tones: QUAL[m[2]] || QUAL[''] };
}
const hz = midi => 440 * Math.pow(2, (midi - 69) / 12);

let enabled = true;
try { enabled = localStorage.getItem('swing-music') !== '0'; } catch (e) { /* ignore */ }

let bus = null, ctx = null;
let wanted = null;     // { id, file }
let current = null;    // what is actually playing
let timer = null;
let audioEl = null;
let unlocked = false;
let seq = null;        // generated sequencer state

function ensureBus() {
  if (bus) return true;
  const out = audioOut();
  if (!out.ctx) return false;
  ctx = out.ctx;
  bus = ctx.createGain();
  bus.gain.value = 0;
  bus.connect(out.master);
  return true;
}

// ---------- tiny instruments ----------
function env(g, t, a, peak, d) {
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + a);
  g.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
}
function osc(type, freq, t, dur, vol, filterHz) {
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.value = freq;
  let node = o;
  if (filterHz) { const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = filterHz; o.connect(f); node = f; }
  node.connect(g);
  g.connect(bus);
  env(g, t, 0.006, vol, dur);
  o.start(t);
  o.stop(t + dur + 0.05);
}
let noiseBuf = null;
function noise(t, dur, vol, type, freq, q = 1) {
  if (!noiseBuf) {
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  const s = ctx.createBufferSource();
  s.buffer = noiseBuf;
  const f = ctx.createBiquadFilter();
  f.type = type; f.frequency.value = freq; f.Q.value = q;
  const g = ctx.createGain();
  s.connect(f); f.connect(g); g.connect(bus);
  env(g, t, 0.003, vol, dur);
  s.start(t, Math.random() * 0.5);
  s.stop(t + dur + 0.05);
}
const bassNote = (midi, t, dur, tuba) => tuba
  ? osc('sawtooth', hz(midi), t, dur, 0.32, 380)
  : (osc('triangle', hz(midi), t, dur, 0.5, 900), osc('sine', hz(midi), t, dur * 0.6, 0.3));
const ride = (t, accent) => noise(t, accent ? 0.42 : 0.28, accent ? 0.11 : 0.07, 'highpass', 7000);
const hat = t => noise(t, 0.05, 0.08, 'highpass', 9000);
const kick = t => { const o = ctx.createOscillator(); const g = ctx.createGain(); o.frequency.setValueAtTime(90, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.15); o.connect(g); g.connect(bus); env(g, t, 0.004, 0.32, 0.18); o.start(t); o.stop(t + 0.25); };
const snare = (t, vol = 0.12) => noise(t, 0.12, vol, 'bandpass', 2200, 0.7);
const brush = (t, dur, vol = 0.05) => noise(t, dur, vol, 'bandpass', 3500, 0.4);
const block = t => osc('sine', 1180, t, 0.05, 0.12);
function chordNotes(ch, key, low = 52) {
  // close voicing above `low`, leaving the root to the bass
  const notes = ch.tones.slice(1).map(iv => {
    let m = 48 + ((ch.root + key + iv) % 12 + 12) % 12;
    while (m < low) m += 12;
    return m;
  });
  return notes.sort((a, b) => a - b);
}
function comp(ch, key, t, dur, bright) {
  chordNotes(ch, key).forEach((m, i) => osc(bright ? 'square' : 'triangle', hz(m), t + i * 0.006, dur, bright ? 0.035 : 0.075, bright ? 2600 : 1800));
}

// ---------- sequencer ----------
function scheduleBar(style, barIdx, t0) {
  const beat = 60 / style.tempo;
  const bar = style.bars[barIdx % style.bars.length];
  const next = style.bars[(barIdx + 1) % style.bars.length];
  const chordAt = b => parseChord(bar.length === 2 ? bar[b < 2 ? 0 : 1] : bar[0]);
  const nextRoot = parseChord(next[0]).root;
  const off = b => t0 + (b + style.swing) * beat;   // swung upbeat of beat b
  const on = b => t0 + b * beat;
  const key = style.key;
  const rootMidi = r => 36 + ((r + key) % 12 + 12) % 12;

  // bass
  if (style.bass === 'two') {
    const c = chordAt(0);
    bassNote(rootMidi(c.root), on(0), beat * 1.6, true);
    bassNote(rootMidi(c.root) + 7, on(2), beat * 1.6, true);
  } else {
    for (let b = 0; b < 4; b++) {
      const c = chordAt(b);
      let m;
      if (b === 0 || (bar.length === 2 && b === 2)) m = rootMidi(c.root);
      else if (b === 3) m = rootMidi(nextRoot) + (Math.random() < 0.5 ? -1 : 1);   // chromatic approach
      else m = rootMidi(c.root) + c.tones[Math.min(c.tones.length - 1, b)] % 12;
      bassNote(m, on(b), beat * 0.9, false);
    }
  }

  // drums
  const d = style.drums;
  if (d === 'dixie') {
    for (let b = 0; b < 4; b++) { if (b % 2) snare(on(b), 0.1); else kick(on(b)); }
    block(off(1)); block(off(3));
  } else if (d === 'brushes') {
    for (let b = 0; b < 4; b++) brush(on(b), beat * 0.9, 0.035);
    brush(on(1), 0.12, 0.07); brush(on(3), 0.12, 0.07);
    if (barIdx % 4 === 3) snare(off(3), 0.04);
  } else {
    for (let b = 0; b < 4; b++) ride(on(b), b % 2 === 1);
    ride(off(1), false); ride(off(3), false);
    hat(on(1)); hat(on(3));
    if (d === 'swing') for (let b = 0; b < 4; b++) kick(on(b));
    if (d === 'hardbop') { snare(on(3), 0.06); if (barIdx % 4 === 3) { snare(off(2), 0.12); kick(on(3)); } }
    if (d === 'bebop' && Math.random() < 0.35) snare(off(Math.floor(Math.random() * 4)), 0.08);
  }

  // comping
  const c0 = chordAt(0), c2 = chordAt(2);
  switch (style.comp) {
    case 'banjo': for (let b = 0; b < 4; b++) comp(chordAt(b), key, on(b), 0.14, true); break;
    case 'charleston': comp(c0, key, on(0), beat * 0.9); comp(c2, key, off(1), beat * 0.6); break;
    case 'bebop': if (Math.random() < 0.7) comp(c0, key, off(Math.random() < 0.5 ? 0 : 1), 0.18); if (Math.random() < 0.6) comp(c2, key, off(2 + (Math.random() < 0.5 ? 0 : 1)), 0.18); break;
    case 'stabs': comp(c0, key, on(1), 0.2); comp(c2, key, on(3), 0.2); if (barIdx % 2) comp(c2, key, off(3), 0.12); break;
    case 'sparse': if (barIdx % 2 === 0) comp(c0, key, on(0), beat * 3.2); else if (Math.random() < 0.5) comp(c0, key, off(1), beat * 1.5); break;
  }
  return t0 + 4 * beat;
}

function startGenerated(id) {
  const style = STYLES[id] || STYLES.swing;
  seq = { style, bar: 0, nextTime: ctx.currentTime + 0.15 };
  timer = setInterval(() => {
    while (seq.nextTime < ctx.currentTime + 0.6) {
      seq.nextTime = scheduleBar(seq.style, seq.bar++, seq.nextTime);
    }
  }, 120);
}

function fade(to, secs) {
  const t = ctx.currentTime;
  bus.gain.cancelScheduledValues(t);
  bus.gain.setValueAtTime(bus.gain.value, t);
  bus.gain.linearRampToValueAtTime(to, t + secs);
}

function stopCurrent() {
  if (timer) { clearInterval(timer); timer = null; }
  seq = null;
  if (audioEl) { const el = audioEl; audioEl = null; el.pause(); el.src = ''; }
  current = null;
}

const LEVEL = 0.55;

function apply() {
  if (!unlocked || !ensureBus()) return;
  const should = enabled && !isMuted() && wanted;
  if (!should) { if (current) { fade(0, 0.4); setTimeout(() => { if (!(enabled && !isMuted() && wanted)) stopCurrent(); }, 450); } return; }
  const key = wanted.id + '|' + (wanted.file || '');
  if (current === key) { fade(LEVEL, 0.5); return; }
  const startNew = () => {
    stopCurrent();
    current = key;
    if (wanted.file) {
      const el = new Audio(wanted.file);
      el.loop = true;
      el.volume = 0.6;
      el.addEventListener('error', () => { if (audioEl === el) { audioEl = null; startGenerated(wanted.id); } });
      audioEl = el;
      el.play().catch(() => { /* waits for next gesture */ });
      bus.gain.value = LEVEL;
    } else {
      startGenerated(wanted.id);
      fade(LEVEL, 1.2);
    }
  };
  if (current) { fade(0, 0.5); setTimeout(startNew, 520); } else startNew();
}

// Public API
export function playMusic(id, file = '') { wanted = { id, file }; apply(); }
export function stopMusic() { wanted = null; apply(); }
export function musicEnabled() { return enabled; }
export function toggleMusic() {
  enabled = !enabled;
  try { localStorage.setItem('swing-music', enabled ? '1' : '0'); } catch (e) { /* ignore */ }
  apply();
  return enabled;
}
onUnlock(() => { unlocked = true; apply(); });
onMuteChange(() => apply());
