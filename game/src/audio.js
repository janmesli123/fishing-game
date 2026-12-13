// Tiny WebAudio synth: no audio files, every sound is a few oscillators or filtered
// noise. The context is created on the first user gesture, as browsers require.

let ctx = null;
let muted = false;

export function setMuted(m) { muted = m; }
export function isMuted() { return muted; }

function ac() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
  }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

function tone(freq, dur, { type = 'sine', gain = 0.12, slide = 0, delay = 0 } = {}) {
  if (muted) return;
  const c = ac(); if (!c) return;
  const t0 = c.currentTime + delay;
  const osc = c.createOscillator();
  const g = c.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t0 + dur);
  g.gain.setValueAtTime(0, t0);
  g.gain.linearRampToValueAtTime(gain, t0 + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(g).connect(c.destination);
  osc.start(t0); osc.stop(t0 + dur + 0.05);
}

function noise(dur, { gain = 0.15, freq = 900, delay = 0 } = {}) {
  if (muted) return;
  const c = ac(); if (!c) return;
  const t0 = c.currentTime + delay;
  const len = Math.floor(c.sampleRate * dur);
  const buf = c.createBuffer(1, len, c.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = c.createBufferSource(); src.buffer = buf;
  const filter = c.createBiquadFilter(); filter.type = 'lowpass'; filter.frequency.value = freq;
  const g = c.createGain(); g.gain.value = gain;
  src.connect(filter).connect(g).connect(c.destination);
  src.start(t0);
}

export const sfx = {
  cast()   { noise(0.35, { gain: 0.06, freq: 2400 }); },
  plop()   { tone(420, 0.16, { slide: -260, gain: 0.14 }); noise(0.12, { gain: 0.05, freq: 700 }); },
  nibble() { tone(760, 0.07, { gain: 0.05 }); },
  bite()   { tone(980, 0.1, { type: 'triangle', gain: 0.16 }); tone(1310, 0.14, { type: 'triangle', gain: 0.16, delay: 0.09 }); noise(0.25, { gain: 0.12, freq: 1100 }); },
  splash() { noise(0.4, { gain: 0.14, freq: 900 }); },
  reel()   { tone(180 + Math.random() * 60, 0.05, { type: 'square', gain: 0.015 }); },
  snap()   { tone(1400, 0.09, { type: 'sawtooth', slide: -1100, gain: 0.1 }); },
  coin()   { tone(1320, 0.09, { type: 'triangle', gain: 0.1 }); tone(1760, 0.16, { type: 'triangle', gain: 0.1, delay: 0.07 }); },
  caught(rarity = 0) {
    const base = [523, 587, 659, 784][rarity] || 523;
    [0, 4, 7, 12].forEach((semi, i) =>
      tone(base * 2 ** (semi / 12), 0.28, { type: 'triangle', gain: 0.12, delay: i * 0.09 }));
    noise(0.5, { gain: 0.08, freq: 800 });
  },
  buy()    { tone(880, 0.1, { type: 'triangle', gain: 0.1 }); tone(1175, 0.18, { type: 'triangle', gain: 0.1, delay: 0.08 }); },
  denied() { tone(220, 0.16, { type: 'square', gain: 0.05 }); },
};
