// Timbre matcher: synthesises the real AY output of a "buzzer" (hardware envelope, optionally
// gated by the tone square wave) and finds the SID waveform / pulse width / octave whose
// harmonic spectrum is closest. Also returns the loudness ratio.

import { AY_DAC } from '../engine/ay.js';

const NH = 24;
const cache = new Map();

function envLevel(shape, step) {
  // step counts envelope steps from the start of a cycle (repeating shapes only)
  if (shape === 8) return 15 - (step & 15);
  if (shape === 12) return step & 15;
  if (shape === 10) { const s = step & 31; return s < 16 ? 15 - s : s - 16; }
  if (shape === 14) { const s = step & 31; return s < 16 ? s : 31 - s; }
  return 15;
}

function harmonics(sig) {
  const n = sig.length, out = new Float64Array(NH + 1);
  let mean = 0; for (const v of sig) mean += v; mean /= n;
  for (let h = 1; h <= NH; h++) {
    let re = 0, im = 0;
    for (let i = 0; i < n; i++) { const a = 2 * Math.PI * h * i / n; re += (sig[i] - mean) * Math.cos(a); im += (sig[i] - mean) * Math.sin(a); }
    out[h] = Math.sqrt(re * re + im * im) / n;
  }
  let rms = 0; for (const v of sig) rms += (v - mean) ** 2;
  return { h: out, rms: Math.sqrt(rms / n) };
}

// AY output over one fundamental period. ratio = tonePeriod / envPeriod (AY register units)
function ayBuzz(shape, ratio, toneOn, phase) {
  const N = 2048;
  const stepsPerCycle = (shape === 10 || shape === 14) ? 32 : 16;
  // in envelope steps: tone period = 2 * (8P)/(16EP) = ratio steps (half period ratio/2)
  const period = toneOn ? ratio : stepsPerCycle;
  const sig = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const t = i / N * period;
    const lv = envLevel(shape, Math.floor(t + phase * stepsPerCycle));
    const gate = toneOn ? ((t % ratio) < ratio / 2 ? 1 : 0) : 1;
    sig[i] = AY_DAC[lv] * gate;
  }
  return { sig, periodSteps: period };
}

function sidWave(kind, pw, mult) {
  const N = 2048, sig = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const ph = (i * mult / N) % 1;
    if (kind === 'saw') sig[i] = ph;
    else if (kind === 'tri') sig[i] = ph < 0.5 ? ph * 2 : 2 - ph * 2;
    else sig[i] = ph < pw ? 0 : 1; // pulse: low while acc < pw
  }
  return sig;
}

function distance(a, b) {
  let ta = 0, tb = 0;
  for (let h = 1; h <= NH; h++) { ta += a.h[h] ** 2; tb += b.h[h] ** 2; }
  let d = 0, wsum = 0;
  for (let h = 1; h <= NH; h++) {
    const da = Math.max(-45, 10 * Math.log10(a.h[h] ** 2 / ta + 1e-12));
    const db = Math.max(-45, 10 * Math.log10(b.h[h] ** 2 / tb + 1e-12));
    const w = 1 / Math.sqrt(h);
    d += w * Math.abs(da - db); wsum += w;
  }
  return d / wsum;
}

const PULSE_WIDTHS = [0.5, 0.375, 0.25, 0.1875, 0.125, 0.0625];

// Returns {wave: SID ctrl byte, pw (12 bit), octave (0 = fundamental, 1 = octave up), gain, dist}
export function matchBuzz(shape, ratio, toneOn) {
  const r = Math.round(ratio * 4) / 4;
  const key = `${shape}|${r}|${toneOn}`;
  if (cache.has(key)) return cache.get(key);
  // average AY spectrum over envelope/tone phase offsets
  const acc = new Float64Array(NH + 1); let rms = 0, period = 1;
  const P = 8;
  for (let p = 0; p < P; p++) {
    const { sig, periodSteps } = ayBuzz(shape, r, toneOn, p / P);
    period = periodSteps;
    const hm = harmonics(sig);
    for (let h = 1; h <= NH; h++) acc[h] += hm.h[h] ** 2 / P;
    rms += hm.rms / P;
  }
  const ay = { h: acc.map(Math.sqrt), rms };
  const all = [];
  for (const oct of [0, 1, 2]) {
    const mult = 2 ** oct;
    const cands = [['saw', 0], ['tri', 0], ...PULSE_WIDTHS.map(w => ['pulse', w])];
    for (const [kind, pw] of cands) {
      const s = harmonics(sidWave(kind, pw, mult));
      all.push({ kind, pw, oct, dist: distance(ay, s), sidRms: s.rms });
    }
  }
  all.sort((a, b) => a.dist - b.dist);
  const mk = (b) => ({
    wave: b.kind === 'saw' ? 0x21 : b.kind === 'tri' ? 0x11 : 0x41,
    pw: Math.round((b.pw || 0.5) * 4096) & 0xFFF, octave: b.oct, dist: b.dist,
    gain: Math.min(1, ay.rms / b.sidRms), // envelope level giving the same loudness as the AY
    periodSteps: period,
  });
  // ranked alternatives (distinct waveform kinds) for listening tests
  const alts = [];
  for (const b of all) { if (!alts.some(a => a.kind === b.kind && a.oct === b.oct)) alts.push(b); if (alts.length >= 4) break; }
  const res = { ...mk(all[0]), alts: alts.map(mk) };
  cache.set(key, res);
  return res;
}

// loudness factor of SID waveforms relative to a 50% pulse at the same envelope level
export function waveGain(wave) {
  const w = wave >> 4;
  if (w & 4) return 1;
  if (w & 8) return 0.577;
  if (w & 2) return 0.577;
  if (w & 1) return 0.577;
  return 0;
}
