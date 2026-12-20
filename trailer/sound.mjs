// The trailer's soundtrack, made from scratch in code: a music bed plus sound effects timed to
// what happens on screen. No samples and no outside music, so there is nothing to license.
//
//   node sound.mjs [out.wav]      -> writes stills/trailer-sound.wav by default
//
// render.mjs calls makeSoundtrack() and mixes the result into docs/trailer.mp4.
// The event times below match the timeline in trailer.js. Change them together.
import { readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DURATION, locate, storyToTrailer, sceneSpan } from "./timeline.js";

export const SR = 48000;
const TAU = Math.PI * 2;

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const seg = (t, a, b) => clamp((t - a) / (b - a), 0, 1);
const smooth = (x) => x * x * (3 - 2 * x);
/** 0 outside [a, b], 1 inside, with fades of fi and fo seconds. */
const win = (t, a, b, fi = 0.5, fo = 0.5) => smooth(seg(t, a - fi, a)) * (1 - smooth(seg(t, b, b + fo)));
const midi = (n) => 440 * 2 ** ((n - 69) / 12);

// A small seeded random generator, so every render sounds the same.
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let x = s;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------- the music
const BPM = 100;
const BEAT = 60 / BPM; // 0.6 s
const BAR = BEAT * 4; // 2.4 s
// A minor, F, C, G: one chord per bar. Notes as MIDI numbers (root, third, fifth, top).
const CHORDS = [
  [57, 60, 64, 69],
  [53, 57, 60, 65],
  [48, 55, 60, 64],
  [55, 59, 62, 67],
];
const chordAt = (t) => CHORDS[Math.floor(t / BAR) % CHORDS.length];

/** How much of each layer plays at story time t (see timeline.js), 0..1. */
const STORY_LAYERS = {
  pad: (t) => 0.55 + 0.45 * seg(t, 7.4, 9.5) - 0.2 * win(t, 18.5, 30, 1, 1) - 0.5 * win(t, 40.95, 42.0, 0.3, 0.4),
  padBright: (t) => seg(t, 7.6, 10) * (1 - 0.85 * win(t, 40.95, 42.0, 0.2, 0.6)),
  tick: (t) => win(t, 0.6, 7.3, 0.4, 0.3),
  kick: (t) => Math.max(0.55 * win(t, 13.8, 17.6, 0.1, 0.3), win(t, 18.6, 40.6, 0.1, 0.25), win(t, 42.3, 43.2, 0.1, 0.1), 0.6 * win(t, 44.4, 48.4, 0.05, 0.5)),
  hats: (t) => Math.max(win(t, 18.6, 30.3, 0.3, 0.3), 0.7 * win(t, 30.6, 40.6, 0.2, 0.3), 0.6 * win(t, 44.4, 48.4, 0.1, 0.5)),
  clap: (t) => Math.max(win(t, 20.7, 30.2, 0.05, 0.1), 0.8 * win(t, 30.6, 35.0, 0.05, 0.1)),
  bass: (t) => Math.max(win(t, 11.7, 40.6, 0.6, 0.3), win(t, 42.2, 43.2, 0.1, 0.2), win(t, 44.4, 48.6, 0.05, 1.2)),
  arp: (t) => Math.max(0.6 * win(t, 9.6, 18.0, 0.8, 0.4), win(t, 18.2, 40.7, 0.3, 0.3), win(t, 42.2, 43.2, 0.2, 0.2), 0.8 * win(t, 44.6, 49.0, 0.2, 1.2)),
  arpFast: (t) => Math.max(win(t, 20.7, 30.3, 0.2, 0.3), win(t, 38.3, 40.7, 0.2, 0.2)),
};
// While the story is stopped for an extra scene, the music keeps playing at the level of a
// story moment that suits the scene: calm for setting up, the full groove for the rest.
const SCENE_MUSIC = { setup: 11.0, modes: 20.0, results: 35.0 };
/** The same layers, at trailer time T. */
const LAYERS = Object.fromEntries(
  Object.entries(STORY_LAYERS).map(([k, f]) => [
    k,
    (T) => {
      const w = locate(T);
      if (T >= DURATION - 3) return k.startsWith("pad") ? f(w.story) : 0; // the last held frame: just the pad
      return f(w.scene ? SCENE_MUSIC[w.scene] : w.story);
    },
  ]),
);

/** One note of the soft lead pluck. */
function pluck(out, t0, freq, gain, pan, decay = 0.28) {
  const n = Math.floor(decay * 5 * SR);
  const i0 = Math.floor(t0 * SR);
  for (let k = 0; k < n; k++) {
    const i = i0 + k;
    if (i >= out.L.length) break;
    const tt = k / SR;
    const env = Math.exp(-tt / decay) * Math.min(1, tt / 0.004);
    const ph = TAU * freq * tt;
    const v = (Math.sin(ph) + 0.35 * Math.sin(2 * ph) * Math.exp(-tt / 0.08) + 0.12 * Math.sin(3 * ph)) * env * gain;
    out.L[i] += v * (1 - pan);
    out.R[i] += v * (1 + pan);
  }
}

function addMusic(out) {
  const { L, R } = out;
  const n = L.length;
  // Pad: detuned sines per chord note, crossfading between bars, with a one-pole lowpass whose
  // cutoff opens when the table appears and closes while the laptop sleeps.
  let lpL = 0;
  let lpR = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const bar = Math.floor(t / BAR);
    const inBar = t - bar * BAR;
    const xf = smooth(seg(inBar, 0, 0.35));
    const cur = CHORDS[bar % 4];
    const prev = CHORDS[(bar + 3) % 4];
    let l = 0;
    let r = 0;
    const bright = LAYERS.padBright(t);
    for (let v = 0; v < 4; v++) {
      for (const [notes, w] of [[cur, xf], [prev, 1 - xf]]) {
        if (w < 0.001) continue;
        const f = midi(notes[v] - 12 * (v === 0 ? 1 : 0));
        const a = Math.sin(TAU * f * 1.003 * t) + 0.3 * Math.sin(TAU * f * 2.006 * t) * bright + 0.12 * Math.sin(TAU * f * 3 * t) * bright;
        const b = Math.sin(TAU * f * 0.997 * t) + 0.3 * Math.sin(TAU * f * 1.994 * t) * bright + 0.12 * Math.sin(TAU * f * 3.01 * t) * bright;
        l += a * w;
        r += b * w;
      }
    }
    const cutoff = 400 + 2600 * bright;
    const k = 1 - Math.exp((-TAU * cutoff) / SR);
    lpL += (l - lpL) * k;
    lpR += (r - lpR) * k;
    const breathe = 0.85 + 0.15 * Math.sin(TAU * 0.11 * t);
    const g = 0.045 * clamp(LAYERS.pad(t), 0, 1) * breathe * seg(t, 0, 1.2) * (1 - smooth(seg(t, DURATION - 2.5, DURATION)));
    L[i] += lpL * g;
    R[i] += lpR * g;
  }

  const noise = rng(7);
  for (let beat = 0; beat * BEAT < DURATION; beat++) {
    const t0 = beat * BEAT;
    const chord = chordAt(t0 + 0.01);
    // A quiet clock tick while the problem scene drags on.
    const tk = LAYERS.tick(t0);
    if (tk > 0.01) click(out, t0, 0.05 * tk, beat % 2 ? 0.15 : -0.15, 2400);
    if (tk > 0.01) click(out, t0 + BEAT / 2, 0.03 * tk, 0, 1800);
    // Kick on every beat.
    const kg = LAYERS.kick(t0);
    if (kg > 0.01) kick(out, t0, 0.32 * kg);
    // Hats on the off beats.
    const hg = LAYERS.hats(t0 + BEAT / 2);
    if (hg > 0.01) hat(out, t0 + BEAT / 2, 0.05 * hg, noise);
    const hg2 = LAYERS.hats(t0 + BEAT * 0.75) * LAYERS.arpFast(t0);
    if (hg2 > 0.01) hat(out, t0 + BEAT * 0.75, 0.025 * hg2, noise);
    // Claps on beats 2 and 4.
    const cg = LAYERS.clap(t0);
    if (cg > 0.01 && beat % 2 === 1) clap(out, t0, 0.09 * cg, noise);
    // Bass: root on the beat, fifth on the and.
    const bg = LAYERS.bass(t0);
    if (bg > 0.01) {
      bassNote(out, t0, midi(chord[0] - 12), BEAT * 0.48, 0.16 * bg);
      if (LAYERS.hats(t0) > 0.3) bassNote(out, t0 + BEAT / 2, midi(chord[0] - 12), BEAT * 0.4, 0.11 * bg);
    }
    // Arpeggio: eighths, or sixteenths when everyone is working at once.
    const ag = LAYERS.arp(t0);
    if (ag > 0.01) {
      const fast = LAYERS.arpFast(t0) > 0.5;
      const steps = fast ? 4 : 2;
      for (let s = 0; s < steps; s++) {
        const idx = beat * steps + s;
        const tones = [chord[1], chord[2], chord[3], chord[2] + 12, chord[3] + 12, chord[1] + 12];
        const note = tones[idx % tones.length] + 12;
        pluck(out, t0 + (s * BEAT) / steps, midi(note), 0.035 * ag, idx % 2 ? 0.35 : -0.35, fast ? 0.16 : 0.26);
      }
    }
  }
}

function kick(out, t0, gain) {
  const i0 = Math.floor(t0 * SR);
  const n = Math.floor(0.4 * SR);
  let ph = 0;
  for (let k = 0; k < n && i0 + k < out.L.length; k++) {
    const tt = k / SR;
    const f = 45 + 95 * Math.exp(-tt / 0.035);
    ph += (TAU * f) / SR;
    const v = Math.sin(ph) * Math.exp(-tt / 0.16) * gain;
    out.L[i0 + k] += v;
    out.R[i0 + k] += v;
  }
}
function hat(out, t0, gain, noise) {
  const i0 = Math.floor(t0 * SR);
  const n = Math.floor(0.08 * SR);
  let prev = 0;
  for (let k = 0; k < n && i0 + k < out.L.length; k++) {
    const x = noise() * 2 - 1;
    const hp = x - prev;
    prev = x;
    const v = hp * Math.exp(-k / SR / 0.018) * gain;
    out.L[i0 + k] += v * 0.8;
    out.R[i0 + k] += v * 1.2;
  }
}
function clap(out, t0, gain, noise) {
  const i0 = Math.floor(t0 * SR);
  const n = Math.floor(0.25 * SR);
  let lp = 0;
  for (let k = 0; k < n && i0 + k < out.L.length; k++) {
    const tt = k / SR;
    const x = noise() * 2 - 1;
    lp += (x - lp) * 0.35;
    const bursts = tt < 0.03 ? 0.6 + 0.4 * Math.sin(TAU * 110 * tt) : 1;
    const v = (x - lp) * Math.exp(-tt / 0.07) * bursts * gain;
    out.L[i0 + k] += v;
    out.R[i0 + k] += v;
  }
}
function bassNote(out, t0, f, len, gain) {
  const i0 = Math.floor(t0 * SR);
  const n = Math.floor((len + 0.05) * SR);
  for (let k = 0; k < n && i0 + k < out.L.length; k++) {
    const tt = k / SR;
    const env = Math.min(1, tt / 0.008) * (1 - smooth(seg(tt, len - 0.04, len + 0.05)));
    const v = (Math.sin(TAU * f * tt) + 0.25 * Math.sin(TAU * 2 * f * tt) + 0.08 * Math.sin(TAU * 3 * f * tt)) * env * gain;
    out.L[i0 + k] += v;
    out.R[i0 + k] += v;
  }
}

// ---------------------------------------------------------------- sound effects
function click(out, t0, gain, pan = 0, freq = 3000) {
  const i0 = Math.floor(t0 * SR);
  const n = Math.floor(0.03 * SR);
  for (let k = 0; k < n && i0 + k < out.L.length; k++) {
    const tt = k / SR;
    const v = Math.sin(TAU * freq * tt) * Math.exp(-tt / 0.004) * gain;
    out.L[i0 + k] += v * (1 - pan);
    out.R[i0 + k] += v * (1 + pan);
  }
}
/** A filtered noise swish whose pitch sweeps from f0 to f1. */
function whoosh(out, t0, len, gain, f0 = 300, f1 = 2500, pan = 0, seed = 1) {
  const noise = rng(seed);
  const i0 = Math.floor(t0 * SR);
  const n = Math.floor(len * SR);
  let lp1 = 0;
  let lp2 = 0;
  for (let k = 0; k < n && i0 + k < out.L.length; k++) {
    const u = k / n;
    const f = f0 * (f1 / f0) ** u;
    const a = 1 - Math.exp((-TAU * f) / SR);
    const x = noise() * 2 - 1;
    lp1 += (x - lp1) * a;
    lp2 += (lp1 - lp2) * a;
    const env = Math.sin(Math.PI * u) ** 1.5;
    const v = (lp1 - lp2) * env * gain * 3;
    out.L[i0 + k] += v * (1 - pan * (1 - 2 * u));
    out.R[i0 + k] += v * (1 + pan * (1 - 2 * u));
  }
}
/** A bell-like chime: a few inharmonic partials that ring out. */
function chime(out, t0, notes, gain, decay = 0.9, gap = 0.07) {
  notes.forEach((m, j) => {
    const f = midi(m);
    const i0 = Math.floor((t0 + j * gap) * SR);
    const n = Math.floor(decay * 5 * SR);
    for (let k = 0; k < n && i0 + k < out.L.length; k++) {
      const tt = k / SR;
      const env = Math.exp(-tt / decay) * Math.min(1, tt / 0.002);
      const v = (Math.sin(TAU * f * tt) + 0.4 * Math.sin(TAU * f * 2.76 * tt) * Math.exp(-tt / 0.15) + 0.2 * Math.sin(TAU * f * 5.4 * tt) * Math.exp(-tt / 0.06)) * env * gain;
      const pan = (j - (notes.length - 1) / 2) * 0.25;
      out.L[i0 + k] += v * (1 - pan);
      out.R[i0 + k] += v * (1 + pan);
    }
  });
}
/** A low, slightly rough two-note "no". */
function errorTone(out, t0, gain) {
  for (const [dt, m] of [[0, 58], [0.13, 53]]) {
    const f = midi(m);
    const i0 = Math.floor((t0 + dt) * SR);
    const n = Math.floor(0.22 * SR);
    for (let k = 0; k < n && i0 + k < out.L.length; k++) {
      const tt = k / SR;
      const env = Math.min(1, tt / 0.005) * Math.exp(-tt / 0.09);
      let v = 0;
      for (let h = 1; h <= 7; h += 2) v += Math.sin(TAU * f * h * tt) / h;
      out.L[i0 + k] += v * env * gain;
      out.R[i0 + k] += v * env * gain;
    }
  }
}
function pop(out, t0, gain, f = 900) {
  const i0 = Math.floor(t0 * SR);
  const n = Math.floor(0.12 * SR);
  let ph = 0;
  for (let k = 0; k < n && i0 + k < out.L.length; k++) {
    const tt = k / SR;
    ph += (TAU * f * (1 + 0.6 * Math.exp(-tt / 0.02))) / SR;
    const v = Math.sin(ph) * Math.exp(-tt / 0.035) * Math.min(1, tt / 0.002) * gain;
    out.L[i0 + k] += v;
    out.R[i0 + k] += v;
  }
}
/** A long rising (or falling) swell for scene changes. */
function riser(out, t0, len, gain, up = true, seed = 3) {
  whoosh(out, t0, len, gain, up ? 200 : 3000, up ? 5000 : 150, 0, seed);
  const i0 = Math.floor(t0 * SR);
  const n = Math.floor(len * SR);
  let ph = 0;
  for (let k = 0; k < n && i0 + k < out.L.length; k++) {
    const u = k / n;
    const f = up ? 110 * 4 ** u : 440 / 4 ** u;
    ph += (TAU * f) / SR;
    const env = up ? u * u : (1 - u) ** 2;
    const v = Math.sin(ph) * env * gain * 0.5;
    out.L[i0 + k] += v;
    out.R[i0 + k] += v;
  }
}
/** A deep hit with a tail, for the big moments. */
function boom(out, t0, gain) {
  kick(out, t0, gain);
  const i0 = Math.floor(t0 * SR);
  const n = Math.floor(2.5 * SR);
  for (let k = 0; k < n && i0 + k < out.L.length; k++) {
    const tt = k / SR;
    const v = Math.sin(TAU * 55 * tt) * Math.exp(-tt / 0.9) * gain * 0.5;
    out.L[i0 + k] += v;
    out.R[i0 + k] += v;
  }
}

// The effects below are written in story time; this moves each one to its trailer time.
const RAW = { click, errorTone, pop, whoosh, riser, boom, chime };
const STORY_FX = Object.fromEntries(Object.entries(RAW).map(([k, f]) => [k, (out, t0, ...rest) => f(out, storyToTrailer(t0), ...rest)]));

function addEffects(out) {
  const { click, errorTone, pop, whoosh, riser, boom, chime } = STORY_FX;
  // The problem: one AI at a time.
  click(out, 0.95, 0.12, -0.2, 1500);
  errorTone(out, 2.8, 0.09); // Claude Code hits its limit
  pop(out, 3.0, 0.12, 700);
  whoosh(out, 3.4, 1.0, 0.16, 400, 2200, 0.5, 11); // copy and paste across
  pop(out, 4.55, 0.12, 820);
  pop(out, 5.5, 0.12, 940);
  // The table rises and draws its rim.
  riser(out, 6.6, 1.15, 0.14, true, 5);
  boom(out, 7.75, 0.45);
  chime(out, 8.4, [69, 76, 81, 88], 0.045, 1.4, 0.12);
  chime(out, 9.3, [64, 69, 76], 0.035, 1.6, 0.18);
  // Typing the request, sending it, approving the plan.
  const keys = rng(21);
  for (let i = 0; i < 46; i++) click(out, 11.95 + (i * 1.6) / 46 + keys() * 0.015, 0.05 + keys() * 0.03, (keys() - 0.5) * 0.4, 2500 + keys() * 1500);
  whoosh(out, 13.65, 0.45, 0.14, 600, 4000, 0, 22);
  chime(out, 14.0, [76, 81], 0.035, 0.6, 0.09);
  for (let i = 0; i < 4; i++) pop(out, 14.3 + i * 0.22, 0.06, 600 + i * 120); // plan rows appear
  click(out, 16.5, 0.16, 0, 1800);
  chime(out, 16.55, [72, 76, 79], 0.04, 0.7, 0.05);
  // Tasks fly to their seats.
  [18.0, 18.12, 18.24, 18.36].forEach((t, i) => whoosh(out, t, 0.85, 0.1, 350, 2600, [-0.4, 0.5, -0.6, 0.3][i], 30 + i));
  // Checks: a fail, a retry, then passes.
  whoosh(out, 23.9, 0.55, 0.09, 1500, 400, 0.3, 40);
  errorTone(out, 24.95, 0.09);
  whoosh(out, 26.0, 0.65, 0.09, 400, 1800, -0.3, 41);
  whoosh(out, 27.3, 0.5, 0.08, 1500, 400, 0.3, 42);
  chime(out, 27.5, [79, 84], 0.04, 0.7, 0.06);
  chime(out, 27.9, [76, 83], 0.04, 0.7, 0.06);
  chime(out, 28.1, [81, 88], 0.045, 0.8, 0.06);
  // Pull requests, the phone, the merge, the issue label.
  chime(out, 30.6, [69, 73, 76, 81], 0.035, 0.9, 0.08);
  [31.1, 31.6, 32.85].forEach((t) => chime(out, t, [88, 93], 0.03, 0.35, 0.09));
  click(out, 32.42, 0.12, 0.4, 1200);
  chime(out, 32.7, [72, 79, 84, 91], 0.05, 1.1, 0.07);
  pop(out, 33.6, 0.1, 1100);
  // Usage alerts and the hand-off to Codex.
  chime(out, 36.45, [81, 81], 0.04, 0.4, 0.16);
  errorTone(out, 38.85, 0.1);
  whoosh(out, 39.2, 0.9, 0.12, 300, 2800, 0.6, 50);
  // Sleep and wake.
  riser(out, 40.85, 0.9, 0.12, false, 60);
  chime(out, 42.05, [72, 79, 84], 0.04, 0.9, 0.1);
  // The finale.
  riser(out, 43.1, 1.3, 0.16, true, 70);
  boom(out, 44.4, 0.5);
  chime(out, 44.45, [69, 76, 81, 88, 93], 0.045, 1.8, 0.08);
  for (let i = 0; i < 6; i++) pop(out, 45.4 + i * 0.16, 0.06, 700 + i * 90);
  chime(out, 48.0, [57, 64, 69, 76], 0.03, 2.4, 0.15);
  addSceneEffects(out);
}

/** Effects for the extra scenes, in trailer time (each list is relative to the scene's start). */
function addSceneEffects(out) {
  const { click, pop, whoosh, riser, boom, chime } = RAW;
  const [setup] = sceneSpan("setup");
  whoosh(out, setup + 0.35, 0.6, 0.09, 500, 2600, 0.4, 80);
  pop(out, setup + 0.9, 0.07, 760);
  pop(out, setup + 1.5, 0.07, 860);
  [2.0, 2.9, 3.7].forEach((d) => click(out, setup + d, 0.11, 0.3, 1900));
  [3.4, 3.58, 3.76].forEach((d, i) => pop(out, setup + d, 0.06, 700 + i * 140));
  click(out, setup + 4.7, 0.15, 0.2, 1700);
  chime(out, setup + 4.75, [72, 76, 79, 84], 0.04, 0.9, 0.06);

  const [modes] = sceneSpan("modes");
  whoosh(out, modes + 0.35, 0.6, 0.09, 500, 2600, 0.4, 81);
  click(out, modes + 1.3, 0.13, 0.3, 1900);
  chime(out, modes + 1.35, [79, 84], 0.035, 0.6, 0.07);
  [2.0, 2.3, 2.6].forEach((d, i) => pop(out, modes + d, 0.07, 650 + i * 130));
  pop(out, modes + 3.6, 0.06, 1050);

  const [res] = sceneSpan("results");
  whoosh(out, res + 0.35, 0.6, 0.09, 500, 2600, 0.4, 82);
  [0.9, 1.18, 1.46, 1.74].forEach((d, i) => pop(out, res + d, 0.06, 650 + i * 110));
  click(out, res + 3.9, 0.14, 0.3, 1800);
  chime(out, res + 3.95, [76, 83], 0.035, 0.6, 0.07);
  // the results: bars fill, then the stamp lands
  whoosh(out, res + 6.35, 0.6, 0.09, 500, 2600, -0.4, 83);
  riser(out, res + 7.1, 1.5, 0.07, true, 84);
  boom(out, res + 9.0, 0.28);
  chime(out, res + 9.02, [69, 76, 81, 88], 0.05, 1.3, 0.07);
  [11.2, 11.5, 11.8].forEach((d, i) => pop(out, res + d, 0.07, 800 + i * 120));
  // built-in rules
  whoosh(out, res + 17.35, 0.6, 0.09, 500, 2600, 0.4, 85);
  [17.9, 18.25, 18.6, 18.95].forEach((d, i) => pop(out, res + d, 0.06, 700 + i * 100));
}

// ---------------------------------------------------------------- narration
// The voiceover is recorded once by narration.py and kept in narration.wav (24 kHz mono),
// with each line's start and end in narration.json. The music ducks under every line.
const VOICE_GAIN = 1.0;
const MUSIC_GAIN = 0.8; // the music on its own, between lines
const MUSIC_UNDER_VOICE = 0.15; // about 14 dB quieter while someone is speaking

export function loadNarration(dir) {
  const lines = JSON.parse(readFileSync(path.join(dir, "narration.json"), "utf8"));
  const wav = readFileSync(path.join(dir, "narration.wav"));
  // Find the "data" chunk of a 16-bit mono WAV.
  let o = 12;
  while (wav.toString("ascii", o, o + 4) !== "data") o += 8 + wav.readUInt32LE(o + 4);
  const rate = wav.readUInt32LE(24);
  const count = wav.readUInt32LE(o + 4) / 2;
  const src = new Float32Array(count);
  for (let i = 0; i < count; i++) src[i] = wav.readInt16LE(o + 8 + i * 2) / 32768;
  // Resample to SR with cubic interpolation.
  const n = Math.floor(DURATION * SR);
  const voice = new Float32Array(n);
  const at = (k) => src[clamp(k, 0, count - 1)];
  for (let i = 0; i < n; i++) {
    const x = (i * rate) / SR;
    const k = Math.floor(x);
    if (k >= count) break;
    const f = x - k;
    const p0 = at(k - 1), p1 = at(k), p2 = at(k + 1), p3 = at(k + 2);
    voice[i] = p1 + 0.5 * f * (p2 - p0 + f * (2 * p0 - 5 * p1 + 4 * p2 - p3 + f * (3 * (p1 - p2) + p3 - p0)));
  }
  return { lines, voice };
}

function duckAt(t, lines) {
  let d = 0;
  for (const { start, end } of lines) d = Math.max(d, win(t, start - 0.05, end + 0.1, 0.25, 0.5));
  return MUSIC_GAIN + (MUSIC_UNDER_VOICE - MUSIC_GAIN) * d;
}

// ---------------------------------------------------------------- mixdown
/** Music and effects, plus the voiceover unless narration is null. */
export function makeSoundtrack(narration = loadNarration(path.dirname(fileURLToPath(import.meta.url)))) {
  const n = Math.floor(DURATION * SR);
  const out = { L: new Float32Array(n), R: new Float32Array(n) };
  addMusic(out);
  addEffects(out);
  // Gentle limiter on the music and effects.
  let peak = 0;
  for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(out.L[i]), Math.abs(out.R[i]));
  const drive = 1.25 / Math.max(peak, 1e-6);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const g = narration ? duckAt(t, narration.lines) : 1;
    const v = narration ? narration.voice[i] * VOICE_GAIN : 0;
    const fade = seg(t, 0, 0.05) * (1 - seg(t, DURATION - 0.6, DURATION));
    out.L[i] = soft(Math.tanh(out.L[i] * drive) * 0.84 * g + v) * fade;
    out.R[i] = soft(Math.tanh(out.R[i] * drive) * 0.84 * g + v) * fade;
  }
  return out;
}

// Leaves everything under 0.85 alone and rounds off peaks above it.
const soft = (x) => (Math.abs(x) <= 0.85 ? x : Math.sign(x) * (0.85 + 0.14 * Math.tanh((Math.abs(x) - 0.85) / 0.14)));

/** 16-bit stereo WAV bytes. */
export function toWav({ L, R }) {
  const n = L.length;
  const buf = Buffer.alloc(44 + n * 4);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + n * 4, 4);
  buf.write("WAVEfmt ", 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(SR, 24);
  buf.writeUInt32LE(SR * 4, 28);
  buf.writeUInt16LE(4, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) {
    buf.writeInt16LE(Math.round(clamp(L[i], -1, 1) * 32767), 44 + i * 4);
    buf.writeInt16LE(Math.round(clamp(R[i], -1, 1) * 32767), 46 + i * 4);
  }
  return buf;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const file = path.resolve(here, process.argv[2] ?? "stills/trailer-sound.wav");
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, toWav(makeSoundtrack()));
  console.log(file);
}
