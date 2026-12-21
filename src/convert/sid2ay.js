// SID register frames -> AY channel frames (50 Hz)
// Each output frame: { ch: [{period, vol, tone, noise}, x3], noise }

import { AY_DAC } from '../engine/ay.js';
import { PAL_CLOCK } from '../engine/sid.js';

const LOG_DAC = AY_DAC.map(v => Math.log(v + 1e-4));

export function linToAyLevel(lin) {
  if (lin < AY_DAC[1] * 0.55) return 0;
  const l = Math.log(lin + 1e-4);
  let best = 1, bd = 1e9;
  for (let v = 1; v < 16; v++) { const d = Math.abs(LOG_DAC[v] - l); if (d < bd) { bd = d; best = v; } }
  return best;
}

function cutoffHz(fcReg, model) {
  if (model === '8580') return 30 + fcReg * 5.8;
  return 215 + 17500 / (1 + Math.exp(-(fcReg - 1350) / 190));
}

export function sidFramesToAY(frames, {
  sidClock = PAL_CLOCK, ayClock = 1773400, voiceMap = [0, 1, 2], volumeBoost = 1.0,
  filterApprox = true, model = '6581', waveGain = true,
} = {}) {
  const out = [];
  const periodScale = ayClock / 16;
  let lastNoise = 1;
  for (const fr of frames) {
    const r = fr.regs, env = fr.env;
    const masterVol = (r[24] & 15) / 15;
    const fcReg = (r[21] & 7) | (r[22] << 3);
    const fc = cutoffHz(fcReg, model);
    const res = r[23] >> 4;
    const mode = (r[24] >> 4) & 7;
    const v3off = (r[24] & 0x80) !== 0;
    const chans = [null, null, null];
    let noiseBest = -1, noiseLin = 0;
    for (let ai = 0; ai < 3; ai++) {
      const v = voiceMap[ai];
      const b = v * 7;
      const freq = r[b] | (r[b + 1] << 8);
      const ctrl = r[b + 4];
      const pw = (r[b + 2] | ((r[b + 3] & 15) << 8));
      const wave = ctrl >> 4;
      const filtered = (r[23] >> v) & 1;
      const silent = (ctrl & 8) || !wave || !freq || (v === 2 && v3off && !filtered);
      const fHz = freq * sidClock / 16777216;
      let lin = (env[v] / 255) * masterVol;
      if (waveGain) {
        if (wave & 4) { const d = Math.max(1, Math.min(4095, pw)) / 4096; lin *= Math.sqrt(Math.max(0.12, Math.sin(Math.PI * d))); }
        else if (wave === 1) lin *= 0.72;
        else if (wave === 2) lin *= 0.85;
        else if (wave === 8) lin *= 0.8;
      }
      if (filterApprox && filtered && mode) {
        const x = Math.max(1, fHz) / fc;
        let g = 0;
        if (mode & 1) g = Math.max(g, 1 / Math.sqrt(1 + x ** 4));
        if (mode & 2) g = Math.max(g, (1 + res / 10) / Math.sqrt(1 + (x - 1 / x) ** 2 * 2));
        if (mode & 4) g = Math.max(g, 1 / Math.sqrt(1 + x ** -4));
        lin *= Math.min(1.4, g);
      } else if (filterApprox && filtered && !mode) lin = 0;
      lin *= volumeBoost;
      const vol = silent ? 0 : linToAyLevel(Math.min(1, lin));
      let period = fHz > 0 ? Math.round(periodScale / fHz) : 4095;
      while (period > 4095) period = Math.round(period / 2);
      if (period < 1) period = 1;
      const noise = !!(wave & 8);
      const tone = !noise && !!(wave & 7);
      if (noise && vol > 0) {
        const np = Math.max(1, Math.min(31, Math.round(periodScale / 16 / Math.max(1, fHz))));
        if (lin > noiseLin) { noiseLin = lin; noiseBest = np; }
      }
      chans[ai] = { period, vol, tone, noise, fHz };
    }
    if (noiseBest > 0) lastNoise = noiseBest;
    out.push({ ch: chans, noise: lastNoise });
  }
  return out;
}

// AY register frames (PT3 player output) -> generic AY channel frames
export function ayRegsToFrames(regFrames) {
  return regFrames.map(r => {
    const ch = [0, 1, 2].map(k => {
      const period = (r[k * 2] | (r[k * 2 + 1] << 8)) || 1;
      const v = r[8 + k];
      return { period, vol: (v & 0x10) ? 15 : (v & 15), tone: !((r[7] >> k) & 1), noise: !((r[7] >> (k + 3)) & 1), env: !!(v & 0x10) };
    });
    return { ch, noise: (r[6] & 31) || 1 };
  });
}
