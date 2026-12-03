// Tiny WebAudio synth: chord cards play real ii-V-I voicings, transposed to each era's key.
let ctx = null;
let master = null;
let muted = false;
let keyOffset = 0;

try { muted = localStorage.getItem('swing-muted') === '1'; } catch (e) { /* ignore */ }

function ensure() {
  if (ctx) return ctx;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  ctx = new AC();
  master = ctx.createGain();
  master.gain.value = 0.22;
  const comp = ctx.createDynamicsCompressor();
  master.connect(comp);
  comp.connect(ctx.destination);
  return ctx;
}

const unlockListeners = [];
export function onUnlock(fn) { unlockListeners.push(fn); }
export function unlockAudio() {
  const c = ensure();
  if (c && c.state === 'suspended') c.resume();
  unlockListeners.splice(0).forEach(fn => fn());
}
// Shared context + output for the music engine (music has its own bus under master).
export function audioOut() { return { ctx: ensure(), master }; }
export function setKey(semitones) { keyOffset = semitones || 0; }
export function isMuted() { return muted; }
const muteListeners = [];
export function onMuteChange(fn) { muteListeners.push(fn); }
export function toggleMute() {
  muted = !muted;
  try { localStorage.setItem('swing-muted', muted ? '1' : '0'); } catch (e) { /* ignore */ }
  muteListeners.forEach(fn => fn(muted));
  return muted;
}

const midiHz = m => 440 * Math.pow(2, (m - 69 + keyOffset) / 12);

function tone(midi, { at = 0, dur = 0.35, type = 'triangle', vol = 0.5, attack = 0.01, bend = 0 } = {}) {
  if (muted) return;
  const c = ensure();
  if (!c) return;
  const t0 = c.currentTime + at;
  const osc = c.createOscillator();
  const g = c.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(midiHz(midi), t0);
  if (bend) osc.frequency.exponentialRampToValueAtTime(midiHz(midi + bend), t0 + dur);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(vol, t0 + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(g);
  g.connect(master);
  osc.start(t0);
  osc.stop(t0 + dur + 0.05);
}

function noise({ at = 0, dur = 0.12, vol = 0.3, freq = 1800 } = {}) {
  if (muted) return;
  const c = ensure();
  if (!c) return;
  const t0 = c.currentTime + at;
  const buf = c.createBuffer(1, Math.floor(c.sampleRate * dur), c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length);
  const src = c.createBufferSource();
  src.buffer = buf;
  const f = c.createBiquadFilter();
  f.type = 'bandpass';
  f.frequency.value = freq;
  const g = c.createGain();
  g.gain.value = vol;
  src.connect(f); f.connect(g); g.connect(master);
  src.start(t0);
}

// Voicings in C (midi). ii = Dm9, V = G13, I = Cmaj9 — rootless-ish piano voicings.
const VOICINGS = {
  ii: [50, 65, 69, 72, 76],
  V: [43, 65, 69, 71, 76],
  I: [48, 64, 67, 71, 74],
};
const BLUES = [60, 63, 65, 66, 67, 70, 72, 75];

export function chord(name, at = 0) {
  const v = VOICINGS[name];
  if (!v) return;
  v.forEach((m, i) => tone(m, { at: at + i * 0.012, dur: 0.9, type: i === 0 ? 'sine' : 'triangle', vol: i === 0 ? 0.45 : 0.22 }));
}

export const sfx = {
  attack() { const m = BLUES[Math.floor(Math.random() * BLUES.length)] + 12; tone(m, { dur: 0.18, type: 'square', vol: 0.12 }); tone(m + 7, { at: 0.07, dur: 0.16, type: 'square', vol: 0.09 }); },
  skill() { tone(55, { dur: 0.3, type: 'sine', vol: 0.35 }); tone(62, { at: 0.04, dur: 0.3, type: 'sine', vol: 0.2 }); },
  power() { [60, 64, 67, 71, 74].forEach((m, i) => tone(m, { at: i * 0.05, dur: 0.6, type: 'triangle', vol: 0.18 })); },
  hit() { noise({ dur: 0.1, vol: 0.35, freq: 900 }); tone(40, { dur: 0.15, type: 'sine', vol: 0.4, bend: -5 }); },
  hurt() { noise({ dur: 0.16, vol: 0.4, freq: 400 }); tone(36, { dur: 0.25, type: 'sawtooth', vol: 0.12, bend: -7 }); },
  block() { noise({ dur: 0.06, vol: 0.25, freq: 5000 }); },
  turnaround() {
    chord('ii', 0); chord('V', 0.22); chord('I', 0.44);
    [72, 76, 79, 83, 86].forEach((m, i) => tone(m, { at: 0.5 + i * 0.06, dur: 0.5, type: 'triangle', vol: 0.18 }));
  },
  release() { tone(70, { dur: 0.5, type: 'sawtooth', vol: 0.12, bend: 3 }); tone(58, { dur: 0.5, type: 'square', vol: 0.08, bend: 3 }); },
  death() { [67, 63, 60, 55].forEach((m, i) => tone(m, { at: i * 0.08, dur: 0.25, type: 'triangle', vol: 0.2 })); },
  victory() { [60, 64, 67, 72, 76, 79].forEach((m, i) => tone(m, { at: i * 0.09, dur: 0.6, type: 'triangle', vol: 0.22 })); chord('I', 0.6); },
  defeat() { [62, 61, 60, 59].forEach((m, i) => tone(m, { at: i * 0.35, dur: 0.5, type: 'sawtooth', vol: 0.1, bend: -1 })); },
  coin() { tone(84, { dur: 0.1, type: 'square', vol: 0.08 }); tone(91, { at: 0.07, dur: 0.18, type: 'square', vol: 0.08 }); },
  click() { tone(79, { dur: 0.05, type: 'sine', vol: 0.12 }); },
  error() { tone(47, { dur: 0.12, type: 'square', vol: 0.1 }); tone(46, { at: 0.1, dur: 0.15, type: 'square', vol: 0.1 }); },
  draw() { noise({ dur: 0.04, vol: 0.06, freq: 3000 }); },
};
