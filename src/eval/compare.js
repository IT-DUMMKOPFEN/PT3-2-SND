// Perceptual comparison of an original PT3 and a converted SNG (or any two renders).
// Each channel is rendered on its own; per 20 ms frame the loudness and a 32-band log-mel spectrum
// are compared. A constant time offset (GoatTracker starts a few frames later) is removed first.

import { renderPT3, renderSNG } from '../engine/render.js';

const SR = 22050, HOP = 441, N = 1024, BANDS = 32;

function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const a = -2 * Math.PI / len, wr = Math.cos(a), wi = Math.sin(a);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let j = 0; j < len / 2; j++) {
        const ur = re[i + j], ui = im[i + j];
        const vr = re[i + j + len / 2] * cr - im[i + j + len / 2] * ci;
        const vi = re[i + j + len / 2] * ci + im[i + j + len / 2] * cr;
        re[i + j] = ur + vr; im[i + j] = ui + vi;
        re[i + j + len / 2] = ur - vr; im[i + j + len / 2] = ui - vi;
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
      }
    }
  }
}

const mel = (f) => 2595 * Math.log10(1 + f / 700);
const BAND_EDGES = (() => {
  const lo = mel(60), hi = mel(9000), e = [];
  for (let b = 0; b <= BANDS; b++) { const m = lo + (hi - lo) * b / BANDS; e.push(Math.round(700 * (10 ** (m / 2595) - 1) / (SR / N))); }
  return e;
})();
const WIN = Float32Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N));

// returns per frame: {loud (dB), spec (Float32Array BANDS, dB)}
export function features(x) {
  const frames = Math.floor((x.length - N) / HOP) + 1;
  const loud = new Float32Array(Math.max(0, frames)), spec = [];
  const re = new Float64Array(N), im = new Float64Array(N);
  for (let f = 0; f < frames; f++) {
    const o = f * HOP;
    let e = 0;
    for (let i = 0; i < N; i++) { const v = x[o + i]; re[i] = v * WIN[i]; im[i] = 0; e += v * v; }
    loud[f] = 10 * Math.log10(e / N + 1e-10);
    fft(re, im);
    const s = new Float32Array(BANDS);
    for (let b = 0; b < BANDS; b++) {
      let p = 0;
      for (let k = BAND_EDGES[b]; k <= Math.max(BAND_EDGES[b], BAND_EDGES[b + 1] - 1); k++) p += re[k] * re[k] + im[k] * im[k];
      s[b] = 10 * Math.log10(p + 1e-9);
    }
    spec.push(s);
  }
  return { loud, spec };
}

function bestLag(a, b, maxLag = 12) {
  let best = 0, bestErr = Infinity;
  const n = Math.min(a.length, b.length) - maxLag;
  for (let l = 0; l <= maxLag; l++) {
    let e = 0;
    for (let i = 0; i < n; i++) e += Math.abs(Math.max(a[i], -60) - Math.max(b[i + l], -60));
    if (e < bestErr) { bestErr = e; best = l; }
  }
  return best;
}

// distance between two feature sets for one channel, lag applied to b
export function channelDistance(A, B, lag) {
  const n = Math.min(A.loud.length, B.loud.length - lag);
  let loudErr = 0, specErr = 0, cnt = 0, onOff = 0;
  for (let i = 0; i < n; i++) {
    const la = A.loud[i], lb = B.loud[i + lag];
    const aOn = la > -50, bOn = lb > -50;
    if (!aOn && !bOn) continue;
    cnt++;
    if (aOn !== bOn) onOff++;
    loudErr += Math.min(30, Math.abs(Math.max(la, -60) - Math.max(lb, -60)));
    // spectral shape: compare band levels relative to the frame loudness (timbre + pitch)
    const sa = A.spec[i], sb = B.spec[i + lag];
    const ma = Math.max(...sa), mb = Math.max(...sb);
    let d = 0;
    for (let k = 0; k < BANDS; k++) d += Math.abs(Math.max(sa[k] - ma, -40) - Math.max(sb[k] - mb, -40));
    specErr += d / BANDS;
  }
  return { frames: cnt, loud: cnt ? loudErr / cnt : 0, spec: cnt ? specErr / cnt : 0, onOff: cnt ? onOff / cnt : 0 };
}

export function score(d) {
  // 100 = identical; loudness error (dB) and spectral error (dB) weighted
  return Math.max(0, 100 - 2.2 * d.loud - 3.0 * d.spec - 40 * d.onOff);
}

// Compare PT3 (chip 0) with SNG, channel by channel. seconds limits the analysed length.
export function comparePt3Sng(mod, song, { seconds = 60, startSeconds = 0, chip = 0, a4 } = {}) {
  const startFrame = Math.round(startSeconds * 50);
  const per = [];
  const ayCh = [], sidCh = [];
  for (let k = 0; k < 3; k++) {
    const mute = [true, true, true, true, true, true]; mute[chip * 3 + k] = false;
    const a = renderPT3(mod, { seconds, sampleRate: SR, stereo: 'mono', mute, startFrame });
    const b = renderSNG(song, { seconds: seconds + 0.5, sampleRate: SR, mute: [k !== 0, k !== 1, k !== 2], a4, startFrame });
    ayCh.push(features(a.L)); sidCh.push(features(b.L));
  }
  // common lag from the summed loudness
  const sumA = ayCh[0].loud.map((_, i) => 10 * Math.log10(ayCh.reduce((s, c) => s + 10 ** (c.loud[i] / 10), 0)));
  const sumB = sidCh[0].loud.map((_, i) => 10 * Math.log10(sidCh.reduce((s, c) => s + 10 ** ((c.loud[i] ?? -100) / 10), 0)));
  const lag = bestLag(sumA, sumB);
  // global gain offset (overall level differences between chips are not musically relevant)
  for (let k = 0; k < 3; k++) per.push(channelDistance(ayCh[k], sidCh[k], lag));
  const tot = per.reduce((s, d) => ({ frames: s.frames + d.frames, loud: s.loud + d.loud * d.frames, spec: s.spec + d.spec * d.frames, onOff: s.onOff + d.onOff * d.frames }), { frames: 0, loud: 0, spec: 0, onOff: 0 });
  if (tot.frames) { tot.loud /= tot.frames; tot.spec /= tot.frames; tot.onOff /= tot.frames; }
  return { lag, channels: per.map(d => ({ ...d, score: score(d) })), total: { ...tot, score: score(tot) } };
}
