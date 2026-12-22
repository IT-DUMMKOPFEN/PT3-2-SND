// SID ADSR envelope simulation at frame resolution (PAL, 19656 cycles per frame).
// Used to fit GoatTracker instruments (attack / release) against target level curves.

export const RATE = [9, 32, 63, 95, 149, 220, 267, 313, 392, 977, 1954, 3126, 3907, 11720, 19532, 31251];
export const FRAME_CYCLES = 19656;
const expDiv = (c) => (c >= 93 ? 1 : c >= 54 ? 2 : c >= 26 ? 4 : c >= 14 ? 8 : c >= 6 ? 16 : 30);

// release from counter value `start` (0..255) with rate r -> levels (0..1) sampled at frame ends
const relCache = new Map();
export function releaseCurve(start, r, frames = 96) {
  const key = (start << 8) | r;
  let c = relCache.get(key);
  if (c && c.length >= frames) return c;
  c = new Float32Array(frames);
  let cnt = start, acc = 0;
  for (let f = 0; f < frames; f++) {
    acc += FRAME_CYCLES;
    for (;;) {
      if (cnt <= 0) { acc = 0; break; }
      const need = RATE[r] * expDiv(cnt);
      if (acc < need) break;
      acc -= need; cnt--;
    }
    c[f] = cnt / 255;
  }
  relCache.set(key, c);
  return c;
}

// frames needed for an attack to reach the top
export function attackFrames(a) { return (RATE[a] * 255) / FRAME_CYCLES; }

// level -> SID sustain nibble (linear)
export const LEVEL = { gamma: 1, floor: 0.015 };
export const sustainOf = (level) => (level < LEVEL.floor ? 0 : Math.max(1, Math.min(15, Math.round(Math.pow(level, LEVEL.gamma) * 15))));

// perceptual compression for error measures
const comp = (x) => Math.pow(Math.max(0, x), 0.6);

// Fit "hold P for h frames, then release with rate R" to a normalized level shape s[0..n)
// (gate frames: shape values where the note is silent inside are ignored for h but count as error).
// Returns {h (Infinity = no gate-off), R, P (relative plateau), err}
export function fitHoldRelease(shape, weight) {
  const n = shape.length;
  if (!n) return { h: Infinity, R: 0, P: 1, err: 0 };
  const w = weight || shape.map(() => 1);
  const pre = [0];
  for (let i = 0; i < n; i++) pre.push(pre[i] + shape[i]);
  let best = null;
  const tryModel = (h, R) => {
    const hh = Math.min(h, n);
    const P = Math.max(0.02, pre[hh] / Math.max(1, hh));
    let err = 0;
    for (let i = 0; i < hh; i++) { const d = comp(shape[i]) - comp(P); err += d * d * w[i]; }
    if (h < n) {
      const rc = releaseCurve(Math.round(P * 255), R, n - h + 1);
      for (let i = h; i < n; i++) { const d = comp(shape[i]) - comp(P * 0 + rc[i - h]); err += d * d * w[i]; }
    }
    if (!best || err < best.err - 1e-9) best = { h: h >= n ? Infinity : h, R, P, err };
  };
  tryModel(Infinity, 0);
  for (let h = 1; h < n; h++) for (let R = 0; R < 12; R++) tryModel(h, R);
  return best;
}
