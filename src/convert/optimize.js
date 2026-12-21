// Song-specific optimisation ("Gründlich"): the global (corpus-trained) parameters are refined for one
// PT3 by coordinate descent, measuring the similarity of trial conversions on two excerpts.

import { pt3GetTime } from '../engine/pt3.js';
import { pt3ToSng } from './pt3tosng.js';
import { comparePt3Sng } from '../eval/compare.js';

export const SONG_SPACE = {
  levelGamma: [0.85, 1.0, 1.15, 1.3],
  fitOverWeight: [0.6, 1.0, 1.6, 2.5],
  retrigRise: [0, 1, 2],
  tableRetrig: [0, 1],
  levelScale: [0.85, 1.0, 1.15],
  buzzGainScale: [0.8, 1.0, 1.25],
  rowCost: [0.1, 0.4, 1.0],
  splitNoise: [0, 1],
  tnPulse: [0, 1],
  maskMerge: [0.05, 0.12, 0.25],
};

export function optimizeSong(mod, { chip = 0, gateTimer = 'auto', seconds = 12, maxEvals = 30, onProgress, base = {} } = {}) {
  const len = pt3GetTime(mod).frames / 50;
  const starts = len > 4 * seconds ? [len * 0.15, len * 0.45, len * 0.75] : [0];
  const secs = Math.min(seconds, Math.max(4, len - 1));
  const cache = new Map();
  const evaluate = (params) => {
    const key = JSON.stringify(params);
    if (cache.has(key)) return cache.get(key);
    const r = pt3ToSng(mod, { chip, gateTimer, params });
    let s = 0;
    for (const st of starts) s += comparePt3Sng(mod, r.song, { seconds: secs, startSeconds: Math.max(0, Math.min(st, len - secs - 1)), chip, a4: r.song.a4 }).total.score;
    const res = { score: s / starts.length, result: r };
    cache.set(key, res);
    return res;
  };
  let best = { ...base };
  let bestEval = evaluate(best);
  const startScore = bestEval.score;
  let evals = 1;
  const total = Math.min(maxEvals, Object.values(SONG_SPACE).reduce((a, v) => a + v.length - 1, 0));
  for (const [k, vals] of Object.entries(SONG_SPACE)) {
    for (const v of vals) {
      if (evals >= maxEvals) break;
      if (best[k] === v) continue;
      const cand = { ...best, [k]: v };
      const e = evaluate(cand);
      evals++;
      onProgress && onProgress(Math.min(0.99, evals / total));
      // only clear improvements count (short excerpts are noisy)
      if (e.score > bestEval.score + 0.4) { best = cand; bestEval = e; }
    }
  }
  return { params: best, startScore, score: bestEval.score, result: bestEval.result, evals };
}
