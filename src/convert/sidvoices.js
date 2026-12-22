// SID register frames / AY register frames -> voice frames for voices2pt3, plus loop detection.

import { PAL_CLOCK } from '../engine/sid.js';
import { ZX_AY_CLOCK } from '../engine/pt3.js';
import { AY_DAC } from '../engine/ay.js';

const DACN = AY_DAC.map(v => v / AY_DAC[15]);
const semiOf = (hz) => 69 + 12 * Math.log2(Math.max(1e-3, hz) / 440);

function cutoffHz(fcReg, model) {
  if (model === '8580') return 30 + fcReg * 5.8;
  return 215 + 17500 / (1 + Math.exp(-(fcReg - 1350) / 190));
}

// frames: [{regs: Uint8Array(25*nsid), env: [3*nsid]}]
export function sidFramesToVoices(frames, { clock = PAL_CLOCK, model = '6581', nsid = 1 } = {}) {
  const nV = 3 * nsid;
  const voices = Array.from({ length: nV }, () => []);
  const prev = new Array(nV).fill(null);
  for (const fr of frames) {
    for (let v = 0; v < nV; v++) {
      const s = (v / 3) | 0, b = s * 25 + (v % 3) * 7, r = fr.regs;
      const ctrl = r[b + 4], gate = ctrl & 1, test = ctrl & 8, wave = ctrl >> 4;
      const freqReg = r[b] | (r[b + 1] << 8);
      const hz = freqReg * clock / 16777216;
      const env = (fr.env[v] || 0) / 255;
      const pw = ((r[b + 2] | ((r[b + 3] & 15) << 8)) || 2048) / 4096;
      let gain = 1;
      if (wave === 1) gain = 0.55; // triangle is softer than a square
      else if (wave === 2) gain = 0.65;
      else if (wave === 4) gain = Math.min(1, 2 * Math.sqrt(Math.max(0.0005, pw * (1 - pw))));
      else if (wave !== 8 && wave) gain = 0.45; // combined waveforms
      // filter (rough): low pass routed voices lose level when the cutoff is below the note
      const f0 = s * 25;
      const routed = r[f0 + 0x17] & (1 << (v % 3));
      const mode = r[f0 + 0x18] >> 4;
      if (routed && (mode & 1) && !(mode & 6)) {
        const fc = cutoffHz((r[f0 + 0x15] & 7) | (r[f0 + 0x16] << 3), model);
        gain *= Math.max(0.25, Math.min(1, fc / Math.max(1, hz * 2.5)));
      }
      const master = (r[f0 + 0x18] & 15) / 15;
      const level = env * gain * master;
      const on = !!wave && !test && level > 0.006 && hz > 8;
      const noise = (wave & 8) !== 0;
      const p = prev[v];
      const onset = !!(gate && (!p || !p.gate || p.test && !test));
      const x = { on, noise, pitch: on ? semiOf(hz) : null, noisePitch: noise ? semiOf(hz) : null, level: on ? level : 0, onset, gate, test };
      voices[v].push(x);
      prev[v] = x;
    }
  }
  return voices;
}

// AY register frames (14 regs per chip) -> voice frames
export function ayFramesToVoices(frames, { clock = ZX_AY_CLOCK, nchip = 1 } = {}) {
  const nV = 3 * nchip;
  const voices = Array.from({ length: nV }, () => []);
  const prevLv = new Array(nV).fill(0);
  for (const fr of frames) {
    for (let v = 0; v < nV; v++) {
      const r = fr[(v / 3) | 0], k = v % 3;
      const per = (r[2 * k] | ((r[2 * k + 1] & 15) << 8)) || 1;
      const toneOn = !(r[7] & (1 << k)), noiseOn = !(r[7] & (8 << k));
      const amp = r[8 + k];
      let level = (amp & 16) ? 0.6 : DACN[amp & 15];
      const on = (toneOn || noiseOn) && level > 0.004;
      if (!on) level = 0;
      const hz = clock / (16 * per);
      const noise = noiseOn && !toneOn;
      const nHz = 6923 / Math.max(1, r[6] & 31);
      const onset = on && (prevLv[v] < 0.01 || level > prevLv[v] * 1.6 + 0.02);
      voices[v].push({ on, noise, pitch: on && toneOn ? semiOf(hz) : (on ? semiOf(nHz) : null), noisePitch: noise ? semiOf(nHz) : null, level, onset });
      prevLv[v] = level;
    }
  }
  return voices;
}

// Loop detection on voice frames: returns {start, length} in frames or null.
export function detectLoop(voices, { minLen = 50 * 8 } = {}) {
  const n = Math.min(...voices.map(v => v.length));
  const sig = new Int32Array(n);
  for (let f = 0; f < n; f++) {
    let h = 17;
    for (const v of voices) {
      const x = v[f];
      const q = x.on ? (((Math.round(x.pitch * 2) & 0x3FF) << 6) | (Math.round(x.level * 15) << 1) | (x.noise ? 1 : 0)) : 0;
      h = (Math.imul(h, 31) + q + (x.onset ? 7919 : 0)) | 0;
    }
    sig[f] = h;
  }
  // the end of the capture repeats with period L: sig[n-L-k] == sig[n-k]
  for (let L = minLen; L <= (n >> 1); L++) {
    let bad = 0, ok = true;
    for (let k = 1; k <= L; k++) { if (sig[n - k] !== sig[n - L - k]) { if (++bad > L * 0.02) { ok = false; break; } } }
    if (!ok) continue;
    // extend backwards
    let s = n - 2 * L, miss = 0;
    while (s > 0) { if (sig[s - 1] !== sig[s - 1 + L]) { if (++miss > 3) break; } s--; }
    return { start: Math.max(0, s + miss), length: L };
  }
  return null;
}

// HVSC Songlengths.md5 ("md5=m:ss[.SSS] m:ss ...") -> Map md5 -> [seconds per subtune]
export function parseSonglengths(text) {
  const map = new Map();
  for (const line of text.split(/\r?\n/)) {
    const m = /^([0-9a-f]{32})=(.*)$/i.exec(line.trim());
    if (!m) continue;
    const secs = m[2].trim().split(/\s+/).map(t => {
      const mm = /^(\d+):(\d+)(?:\.(\d+))?/.exec(t);
      return mm ? (+mm[1]) * 60 + (+mm[2]) + (mm[3] ? +('0.' + mm[3]) : 0) : 0;
    });
    map.set(m[1].toLowerCase(), secs);
  }
  return map;
}
